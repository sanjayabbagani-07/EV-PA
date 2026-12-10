import { looksSensitive } from './redact.mjs';

// In-memory adapter for tests and explicitly temporary deployments; all state is lost on restart.
const DEVICE_ONLINE_MS = 90_000;

export class InMemoryStore {
  durable = false;
  #tasks = new Map();
  #approvals = new Map();
  #memories = new Map();
  #pairings = new Map();
  #devices = new Map();
  #deviceCommands = new Map();
  #deviceCommandWaiters = new Map();
  #conversations = new Map();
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
  async saveTask(task) { task.updatedAt = new Date(this.now()).toISOString(); this.#tasks.set(task.id, task); return task; }
  async listTasks(userId, limit = 30) {
    return [...this.#tasks.values()].filter((t) => t.userId === userId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  }

  async createRoutine(routine) {
    const key = `${routine.userId}:${routine.id}`;
    if (this.#routines.has(key)) return null;
    this.#routines.set(key, structuredClone(routine));
    return structuredClone(routine);
  }
  async getRoutine(id, userId) {
    const routine = this.#routines.get(`${userId}:${id}`);
    return routine ? structuredClone(routine) : null;
  }
  async listRoutines(userId, limit = 30) {
    return [...this.#routines.values()]
      .filter((routine) => routine.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((routine) => structuredClone(routine));
  }
  async saveRoutine(routine) {
    const key = `${routine.userId}:${routine.id}`;
    if (!this.#routines.has(key)) return false;
    routine.updatedAt = new Date(this.now()).toISOString();
    this.#routines.set(key, structuredClone(routine));
    return true;
  }
  async transitionRoutine(id, userId, action, now = this.now()) {
    const key = `${userId}:${id}`;
    const routine = this.#routines.get(key);
    if (!routine) return { ok: false, code: 'ROUTINE_NOT_FOUND' };
    if (action === 'pause') {
      if (routine.status !== 'active') return { ok: false, code: 'ROUTINE_NOT_ACTIVE' };
      routine.status = 'paused';
    } else if (action === 'resume') {
      if (routine.status !== 'paused' || !routine.nextRunAt) return { ok: false, code: 'ROUTINE_NOT_RESUMABLE' };
      if (Date.parse(routine.nextRunAt) <= now) routine.nextRunAt = new Date(now + 60_000).toISOString();
      routine.status = 'active';
    } else if (action === 'cancel') {
      routine.status = 'cancelled';
      routine.nextRunAt = null;
    } else {
      throw new Error('Unsupported routine transition.');
    }
    routine.updatedAt = new Date(now).toISOString();
    return { ok: true, routine: structuredClone(routine) };
  }
  async deleteRoutine(id, userId) { return this.#routines.delete(`${userId}:${id}`); }
  async claimDueRoutines(now = this.now(), limit = 10) {
    const due = [...this.#routines.values()]
      .filter((routine) => routine.status === 'active' && Date.parse(routine.nextRunAt || '') <= now &&
        !(routine.runs || []).some((run) => ['starting', 'queued', 'running', 'awaiting_approval'].includes(run.status)))
      .sort((a, b) => a.nextRunAt.localeCompare(b.nextRunAt))
      .slice(0, limit);
    for (const routine of due) {
      const scheduledFor = routine.nextRunAt;
      routine.runs = [...(routine.runs || []), {
        id: crypto.randomUUID(), scheduledFor, startedAt: new Date(now).toISOString(),
        taskId: null, status: 'starting',
      }].slice(-30);
      routine.lastRunAt = new Date(now).toISOString();
      routine.nextRunAt = routine.repeatIntervalMs
        ? new Date(now + routine.repeatIntervalMs).toISOString()
        : null;
      if (!routine.repeatIntervalMs) routine.status = 'completed';
      routine.updatedAt = new Date(now).toISOString();
    }
    return due.map((routine) => structuredClone(routine));
  }
  async updateRoutineRun(userId, routineId, runId, update) {
    const routine = this.#routines.get(`${userId}:${routineId}`);
    const run = routine?.runs?.find((item) => item.id === runId);
    if (!run) return false;
    Object.assign(run, update);
    routine.updatedAt = new Date(this.now()).toISOString();
    return true;
  }
  async reconcileRoutineRuns(now = this.now()) {
    for (const routine of this.#routines.values()) {
      for (const run of routine.runs || []) {
        if (!['starting', 'queued', 'running', 'awaiting_approval'].includes(run.status)) continue;
        if (!run.taskId) {
          if (now - Date.parse(run.startedAt) > 120_000) {
            run.status = 'failed';
            run.error = 'The backend restarted before this scheduled task could be recorded.';
          }
          continue;
        }
        const task = this.#tasks.get(run.taskId);
        if (!task || task.userId !== routine.userId) {
          run.status = 'failed';
          run.error = 'The scheduled task record is unavailable.';
        } else {
          run.status = task.status;
          if (['completed', 'failed', 'cancelled', 'timed_out'].includes(task.status)) run.finishedAt = task.finishedAt || new Date(now).toISOString();
        }
      }
    }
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

  async addMemory(userId, text) {
    if (looksSensitive(text)) return null;
    const list = this.#memories.get(userId) ?? [];
    if (list.length >= this.maxMemoriesPerUser) return null;
    const mem = { id: crypto.randomUUID(), text, createdAt: new Date(this.now()).toISOString() };
    list.push(mem);
    this.#memories.set(userId, list);
    return mem;
  }
  async listMemories(userId) { return [...(this.#memories.get(userId) ?? [])]; }
  async hasMemory(userId, id) { return (this.#memories.get(userId) ?? []).some((m) => m.id === id); }
  async deleteMemory(userId, id) {
    const list = this.#memories.get(userId) ?? [];
    const next = list.filter((m) => m.id !== id);
    this.#memories.set(userId, next);
    return next.length !== list.length;
  }
  async updateMemory(userId, id, text) {
    if (looksSensitive(text)) return false;
    const memory = (this.#memories.get(userId) ?? []).find((item) => item.id === id);
    if (!memory) return false;
    memory.text = text;
    memory.updatedAt = new Date(this.now()).toISOString();
    return true;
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

  async sweep() {
    for (const [id, pairing] of this.#pairings) {
      if (pairing.status !== 'pending' || pairing.expiresAt <= this.now()) this.#pairings.delete(id);
    }
  }
}
