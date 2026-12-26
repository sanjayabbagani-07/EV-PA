import { looksSensitive } from './redact.mjs';
import { normalizeMemoryMeta, isMemoryExpired } from './memory.mjs';

// In-memory adapter for tests and explicitly temporary deployments; all state is lost on restart.
const DEVICE_ONLINE_MS = 90_000;

export class InMemoryStore {
  durable = false;
  #tasks = new Map();
  #approvals = new Map();
  #memories = new Map();
  #memorySettings = new Map();
  #pairings = new Map();
  #devices = new Map();
  #deviceCommands = new Map();
  #deviceCommandWaiters = new Map();
  #conversations = new Map();
  #schedules = new Map();
  #scheduleRuns = new Map();
  #notificationSettings = new Map();
  #notifications = new Map();
  #appNotes = new Map();
  #routines = new Map();
  constructor({ now = () => Date.now(), maxMemoriesPerUser = 100 } = {}) {
    this.now = now;
    this.maxMemoriesPerUser = maxMemoriesPerUser;
  }

  async createTask(task) {
    await this.sweep();
    this.#tasks.set(task.id, task);
    return task;
  }
  async getTask(id, ownerId) {
    const task = this.#tasks.get(id);
    return task && (ownerId === undefined || task.userId === ownerId) ? task : null;
  }
  async getTaskByIdempotencyKey(ownerId, idempotencyKey) {
    if (!idempotencyKey) return null;
    for (const task of this.#tasks.values()) {
      if (task.userId === ownerId && task.idempotencyKey === idempotencyKey) return task;
    }
    return null;
  }
  async saveTask(task) { task.updatedAt = new Date(this.now()).toISOString(); this.#tasks.set(task.id, task); return task; }
  async listTasks(userId, limit = 30) {
    return [...this.#tasks.values()].filter((t) => t.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  }
  async recoverInterruptedTasks(now = this.now()) {
    const recovered = [];
    for (const task of this.#tasks.values()) {
      if (!['queued', 'running', 'planning', 'verifying'].includes(task.status)) continue;
      const inFlight = task._internal?.inFlightOp;
      const hasUnverifiedReceipt = Array.isArray(task.receipts) && task.receipts.some((r) => r.status === 'accepted' || r.status === 'unverified');
      const uncertainSideEffect = Boolean(inFlight?.sideEffects || hasUnverifiedReceipt);
      const finishedAt = new Date(now).toISOString();
      task.status = uncertainSideEffect ? 'unverified' : 'failed';
      task.canonicalStatus = task.status;
      task.taskState = task.status;
      task.finishedAt = finishedAt;
      task.pendingApprovalId = null;
      task.progress = { ...task.progress, phase: task.status };
      task.error = uncertainSideEffect
        ? { code: 'UNCERTAIN_SIDE_EFFECT_ON_RESTART', message: 'The backend restarted while a side-effecting action was in flight. Observe device/service state before retrying.' }
        : { code: 'BACKEND_RESTARTED', message: 'The backend restarted during this task, so EV cannot confirm its outcome. Review before starting it again.' };
      if (inFlight && Array.isArray(task.receipts)) {
        task.receipts.push({
          taskId: task.id,
          stepId: inFlight.stepId || inFlight.operationId,
          toolId: inFlight.tool,
          operationId: inFlight.operationId,
          status: uncertainSideEffect ? 'unverified' : 'failed',
          summary: `${inFlight.tool} interrupted by backend restart`,
          evidenceRef: null,
          startedAt: inFlight.startedAt || finishedAt,
          completedAt: finishedAt,
          retryable: false,
          errorCode: task.error.code,
          nextAction: uncertainSideEffect ? 'observe_before_retry' : 'new_task_required',
        });
      }
      task._internal = null;
      task.updatedAt = finishedAt;
      await this.expireApprovalsForTask(task.id, 'expired', task.userId);
      recovered.push(task);
    }
    return recovered;
  }

  async createConversation(ownerId, id, title = 'New conversation') {
    const key = `${ownerId}:${id}`;
    if (!this.#conversations.has(key)) {
      const now = new Date(this.now()).toISOString();
      this.#conversations.set(key, { id, title, createdAt: now, updatedAt: now, archivedAt: null, messages: [] });
    }
    return this.getConversation(ownerId, id);
  }
  async listConversations(ownerId, limit = 50) {
    return [...this.#conversations.entries()]
      .filter(([key]) => key.startsWith(`${ownerId}:`))
      .map(([, conversation]) => ({
        id: conversation.id, title: conversation.title, createdAt: conversation.createdAt,
        updatedAt: conversation.updatedAt, archivedAt: conversation.archivedAt,
        messageCount: conversation.messages.length,
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit);
  }
  async getConversation(ownerId, id) {
    const conversation = this.#conversations.get(`${ownerId}:${id}`);
    return conversation ? structuredClone(conversation) : null;
  }
  async appendConversationMessage(ownerId, conversationId, { id, role, text }) {
    const conversation = this.#conversations.get(`${ownerId}:${conversationId}`);
    if (!conversation || conversation.archivedAt) return null;
    if (!conversation.messages.some((message) => message.id === id)) {
      conversation.messages.push({ id, role, text, createdAt: new Date(this.now()).toISOString() });
      conversation.updatedAt = new Date(this.now()).toISOString();
    }
    return this.getConversation(ownerId, conversationId);
  }
  async archiveConversation(ownerId, id) {
    const conversation = this.#conversations.get(`${ownerId}:${id}`);
    if (!conversation) return false;
    conversation.archivedAt ??= new Date(this.now()).toISOString();
    return true;
  }
  async deleteConversation(ownerId, id) {
    return this.#conversations.delete(`${ownerId}:${id}`);
  }

  async createApproval(approval) { this.#approvals.set(approval.id, approval); return approval; }
  async getApproval(id, ownerId) {
    const approval = this.#approvals.get(id);
    return approval && (ownerId === undefined || approval.userId === ownerId) ? approval : null;
  }
  async saveApproval(approval) { this.#approvals.set(approval.id, approval); return approval; }
  // Atomic compare-and-set: one decision per approval, only by its owner, only before expiry.
  async claimApproval(id, userId, decision, now = this.now()) {
    const a = this.#approvals.get(id);
    if (!a || a.userId !== userId) return { ok: false, code: 'APPROVAL_NOT_FOUND' };
    if (a.status !== 'pending') return { ok: false, code: 'APPROVAL_ALREADY_RESOLVED', approval: a };
    a.decidedAt = new Date(now).toISOString();
    if (now > a.expiresAt) { a.status = 'expired'; return { ok: false, code: 'APPROVAL_EXPIRED', approval: a }; }
    a.status = decision === 'approve' ? 'approved' : 'rejected';
    return { ok: true, approval: a };
  }
  async expireApprovalsForTask(taskId, status = 'expired', ownerId) {
    for (const a of this.#approvals.values()) {
      if (a.taskId === taskId && (ownerId === undefined || a.userId === ownerId) && a.status === 'pending') {
        a.status = status;
        a.decidedAt = new Date(this.now()).toISOString();
      }
    }
  }

  async addMemory(userId, text, meta = {}) {
    if (looksSensitive(text)) return null;
    const settings = await this.getMemorySettings(userId);
    if (!settings.enabled && meta.force !== true) return null;
    const list = this.#memories.get(userId) ?? [];
    if (list.length >= this.maxMemoriesPerUser) return null;
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const normalized = normalizeMemoryMeta(meta, nowMs);
    const mem = {
      id: crypto.randomUUID(),
      text,
      ...normalized,
      createdAt: nowIso,
      updatedAt: nowIso,
      lastUsedAt: null,
    };
    list.push(mem);
    this.#memories.set(userId, list);
    return mem;
  }
  async listMemories(userId, { includeExpired = false } = {}) {
    const nowMs = this.now();
    return [...(this.#memories.get(userId) ?? [])].filter((m) => includeExpired || !isMemoryExpired(m, nowMs));
  }
  async hasMemory(userId, id) { return (this.#memories.get(userId) ?? []).some((m) => m.id === id); }
  async deleteMemory(userId, id) {
    const list = this.#memories.get(userId) ?? [];
    const next = list.filter((m) => m.id !== id);
    this.#memories.set(userId, next);
    return next.length !== list.length;
  }
  async updateMemory(userId, id, textOrPatch) {
    const patch = typeof textOrPatch === 'string' ? { text: textOrPatch } : (textOrPatch || {});
    if (patch.text !== undefined && looksSensitive(patch.text)) return false;
    const memory = (this.#memories.get(userId) ?? []).find((item) => item.id === id);
    if (!memory) return false;
    if (patch.text !== undefined) memory.text = patch.text;
    const stamp = new Date(this.now()).toISOString();
    const meta = normalizeMemoryMeta({
      ...memory,
      ...patch,
      source: patch.source || 'owner_correction',
      userApproved: true,
      correctedAt: stamp,
    }, this.now());
    Object.assign(memory, meta);
    memory.updatedAt = stamp;
    return true;
  }
  async touchMemories(userId, ids = [], now = this.now()) {
    const idSet = new Set(ids);
    if (!idSet.size) return;
    const stamp = new Date(now).toISOString();
    for (const m of this.#memories.get(userId) ?? []) {
      if (idSet.has(m.id)) m.lastUsedAt = stamp;
    }
  }
  async getMemorySettings(userId) {
    return this.#memorySettings.get(userId) || { enabled: true };
  }
  async setMemorySettings(userId, { enabled }) {
    const next = { enabled: Boolean(enabled), updatedAt: new Date(this.now()).toISOString() };
    this.#memorySettings.set(userId, next);
    return next;
  }

  async createPairing(pairing) {
    for (const [id, current] of this.#pairings) {
      if (current.expiresAt <= pairing.createdAt || current.status !== 'pending') this.#pairings.delete(id);
    }
    this.#pairings.set(pairing.id, pairing);
    return pairing;
  }
  async consumePairing(codeHash, now = this.now()) {
    for (const pairing of this.#pairings.values()) {
      if (pairing.status !== 'pending' || pairing.codeHash !== codeHash) continue;
      if (pairing.expiresAt <= now) {
        pairing.status = 'expired';
        return null;
      }
      pairing.status = 'consumed';
      pairing.consumedAt = new Date(now).toISOString();
      return pairing;
    }
    return null;
  }
  async createDevice(device) { this.#devices.set(device.id, device); return device; }
  async getDevice(id) { return this.#devices.get(id) ?? null; }
  async getDeviceByTokenHash(tokenHash) {
    return [...this.#devices.values()].find((device) => device.status === 'active' && device.tokenHash === tokenHash) ?? null;
  }
  async listDevices(userId) {
    return [...this.#devices.values()]
      .filter((device) => device.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async touchDevice(id, now = this.now(), capabilities) {
    const device = this.#devices.get(id);
    if (!device || device.status !== 'active') return null;
    device.lastSeenAt = new Date(now).toISOString();
    if (capabilities) {
      device.accessibilityEnabled = capabilities.accessibilityEnabled;
      device.appDiscoveryAvailable = capabilities.appDiscoveryAvailable;
      if (capabilities.screenCaptureEnabled !== undefined) {
        device.screenCaptureEnabled = capabilities.screenCaptureEnabled;
      }
    }
    return device;
  }
  hasConnectedDevice(userId) {
    const now = this.now();
    return [...this.#devices.values()].some((device) =>
      device.userId === userId && device.platform === 'android' && device.status === 'active' &&
      Number.isFinite(Date.parse(device.lastSeenAt || '')) && now - Date.parse(device.lastSeenAt) <= DEVICE_ONLINE_MS
    );
  }
  async createDeviceCommand(command) {
    const device = this.#devices.get(command.deviceId);
    if (!device || device.userId !== command.userId || device.status !== 'active' ||
        !Number.isFinite(Date.parse(device.lastSeenAt || '')) || command.createdAt - Date.parse(device.lastSeenAt) > DEVICE_ONLINE_MS) {
      return null;
    }
    this.#deviceCommands.set(command.id, { ...command, status: 'queued', result: null });
    return this.#deviceCommands.get(command.id);
  }
  async claimNextDeviceCommand(deviceId, now = this.now()) {
    for (const command of this.#deviceCommands.values()) {
      if (command.deviceId !== deviceId || command.status !== 'queued') continue;
      if (command.expiresAt <= now) {
        this.#finishDeviceCommand(command, {
          ok: false,
          error: { code: 'COMMAND_EXPIRED', message: 'The Android command expired before delivery.' },
          verified: false,
        }, 'expired');
        continue;
      }
      command.status = 'dispatched';
      command.dispatchedAt = new Date(now).toISOString();
      return {
        id: command.id,
        ...(command.operationId ? { operationId: command.operationId } : {}),
        ...(command.taskId ? { taskId: command.taskId } : {}),
        action: command.action,
        arguments: command.arguments,
        expiresAt: command.expiresAt,
      };
    }
    return null;
  }
  async completeDeviceCommand(deviceId, id, result, now = this.now()) {
    const command = this.#deviceCommands.get(id);
    if (!command || command.deviceId !== deviceId || command.status !== 'dispatched') return false;
    this.#finishDeviceCommand(command, result, result.ok ? 'completed' : 'failed', now);
    return true;
  }
  waitForDeviceCommand(id, { signal, timeoutMs = 30_000 } = {}) {
    const command = this.#deviceCommands.get(id);
    if (!command) return Promise.resolve(null);
    if (command.status === 'completed' || command.status === 'failed' || command.status === 'expired' || command.status === 'cancelled') {
      return Promise.resolve(command.result);
    }
    return new Promise((resolve) => {
      let timer;
      const finish = (result) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.#deviceCommandWaiters.delete(id);
        resolve(result);
      };
      const onAbort = () => finish({
        ok: false,
        error: { code: 'CANCELLED', message: 'Android command was cancelled.' },
        verified: false,
      });
      this.#deviceCommandWaiters.set(id, finish);
      timer = setTimeout(() => {
        const current = this.#deviceCommands.get(id);
        if (current && (current.status === 'queued' || current.status === 'dispatched')) {
          this.#finishDeviceCommand(current, {
            ok: false,
            error: { code: 'COMMAND_TIMEOUT', message: 'The Android device did not complete the command in time.' },
            verified: false,
          }, 'expired');
        }
        finish(this.#deviceCommands.get(id)?.result ?? null);
      }, timeoutMs);
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
  async cancelDeviceCommand(id) {
    const command = this.#deviceCommands.get(id);
    if (!command || ['completed', 'failed', 'expired', 'cancelled'].includes(command.status)) return false;
    this.#finishDeviceCommand(command, {
      ok: false,
      error: { code: 'CANCELLED', message: 'Android command was cancelled.' },
      verified: false,
    }, 'cancelled');
    return true;
  }
  async deleteDeviceCommand(id) {
    const command = this.#deviceCommands.get(id);
    if (!command || command.status === 'queued' || command.status === 'dispatched') return false;
    this.#deviceCommands.delete(id);
    return true;
  }
  #finishDeviceCommand(command, result, status, now = this.now()) {
    command.status = status;
    command.finishedAt = new Date(now).toISOString();
    command.result = result;
    this.#deviceCommandWaiters.get(command.id)?.(result);
  }
  async revokeDevice(userId, id, now = this.now()) {
    const device = this.#devices.get(id);
    if (!device || device.userId !== userId || device.status !== 'active') return false;
    device.status = 'revoked';
    device.tokenHash = null;
    device.revokedAt = new Date(now).toISOString();
    for (const command of this.#deviceCommands.values()) {
      if (command.deviceId === id && (command.status === 'queued' || command.status === 'dispatched')) {
        this.#finishDeviceCommand(command, {
          ok: false,
          error: { code: 'DEVICE_REVOKED', message: 'The paired Android device was revoked.' },
          verified: false,
        }, 'cancelled', now);
      }
    }
    return true;
  }

  async createSchedule(schedule) { this.#schedules.set(schedule.id, structuredClone(schedule)); return structuredClone(schedule); }
  async getSchedule(id, ownerId) {
    const s = this.#schedules.get(id);
    return s && (ownerId === undefined || s.userId === ownerId) ? structuredClone(s) : null;
  }
  async saveSchedule(schedule) {
    schedule.updatedAt = new Date(this.now()).toISOString();
    this.#schedules.set(schedule.id, structuredClone(schedule));
    return structuredClone(schedule);
  }
  async listSchedules(ownerId) {
    return [...this.#schedules.values()]
      .filter((s) => ownerId === undefined || s.userId === ownerId)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map((s) => structuredClone(s));
  }
  async createScheduleRun(run) {
    if (run.idempotencyKey) {
      for (const existing of this.#scheduleRuns.values()) {
        if (existing.userId === run.userId && existing.idempotencyKey === run.idempotencyKey) return null;
      }
    }
    this.#scheduleRuns.set(run.id, structuredClone(run));
    return structuredClone(run);
  }
  async saveScheduleRun(run) {
    this.#scheduleRuns.set(run.id, structuredClone(run));
    return structuredClone(run);
  }
  async listScheduleRuns(ownerId, scheduleId, limit = 30) {
    return [...this.#scheduleRuns.values()]
      .filter((r) => r.userId === ownerId && (!scheduleId || r.scheduleId === scheduleId))
      .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
      .slice(0, limit)
      .map((r) => structuredClone(r));
  }

  async getNotificationSettings(ownerId) {
    return this.#notificationSettings.get(ownerId) || { enabled: false, allowContextRead: false };
  }
  async setNotificationSettings(ownerId, { enabled, allowContextRead }) {
    const next = { enabled: Boolean(enabled), allowContextRead: Boolean(allowContextRead), updatedAt: new Date(this.now()).toISOString() };
    this.#notificationSettings.set(ownerId, next);
    return next;
  }
  async addNotification(ownerId, item) {
    const list = this.#notifications.get(ownerId) ?? [];
    list.unshift(structuredClone(item));
    if (list.length > 50) list.length = 50;
    this.#notifications.set(ownerId, list);
    return item;
  }
  async listNotifications(ownerId, limit = 20) {
    return (this.#notifications.get(ownerId) ?? []).slice(0, limit).map((n) => structuredClone(n));
  }
  async clearNotifications(ownerId) {
    this.#notifications.delete(ownerId);
    return true;
  }

  async listAppNotes(ownerId) {
    const map = this.#appNotes.get(ownerId);
    return map ? [...map.values()].map((item) => structuredClone(item)) : [];
  }
  async setAppNote(ownerId, app, noteText) {
    const cleanApp = String(app || '').trim().slice(0, 120);
    const cleanText = String(noteText || '').trim().slice(0, 200);
    if (!cleanApp || !cleanText || looksSensitive(cleanText)) return null;
    const map = this.#appNotes.get(ownerId) ?? new Map();
    const key = cleanApp.toLowerCase();
    const existing = map.get(key);
    if (!existing && map.size >= 10) return null;
    const notes = existing ? [...existing.notes] : [];
    if (notes.length >= 5) return null;
    notes.push(cleanText);
    const entry = {
      id: existing?.id || `app-note:${ownerId}:${key}`,
      app: existing?.app || cleanApp,
      notes,
      updatedAt: new Date(this.now()).toISOString(),
    };
    map.set(key, entry);
    this.#appNotes.set(ownerId, map);
    return structuredClone(entry);
  }
  async deleteAppNotes(ownerId, app) {
    const map = this.#appNotes.get(ownerId);
    if (!map) return false;
    return map.delete(String(app || '').trim().toLowerCase());
  }

  async createRoutine(routine) {
    const item = structuredClone(routine);
    this.#routines.set(item.id, item);
    return structuredClone(item);
  }
  async getRoutine(id, ownerId) {
    const item = this.#routines.get(id);
    return item && (ownerId === undefined || item.userId === ownerId) ? structuredClone(item) : null;
  }
  async listRoutines(ownerId) {
    return [...this.#routines.values()]
      .filter((r) => ownerId === undefined || r.userId === ownerId)
      .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)))
      .map((r) => structuredClone(r));
  }
  async deleteRoutine(id, ownerId) {
    const item = this.#routines.get(id);
    if (!item || (ownerId !== undefined && item.userId !== ownerId)) return false;
    return this.#routines.delete(id);
  }

  async sweep() {
    for (const [id, pairing] of this.#pairings) {
      if (pairing.status !== 'pending' || pairing.expiresAt <= this.now()) this.#pairings.delete(id);
    }
  }
}
