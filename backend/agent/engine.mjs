// EV Agent engine.
//   request -> understand -> plan -> select tool -> check permission -> execute -> observe -> verify -> continue/finish
// The model proposes tool calls; this code validates them, applies policy, asks the user when needed,
// executes with timeouts, feeds the observation back, and enforces step/time limits.
import crypto from 'node:crypto';
import { AgentError } from './errors.mjs';
import { redact, redactDeep } from './redact.mjs';
import { evaluate, computeApprovalDigest, verifyApprovalBinding, extractActionTarget, canonicalizeValue, TypedLineGuard } from './policy.mjs';
import { buildAgentSystemPrompt } from './prompt.mjs';
import { DEFAULT_MODEL } from './gemini.mjs';
import { createProviderChain } from './providers.mjs';
import { matchFastCommand } from './fast-router.mjs';
import { rankMemories } from './memory.mjs';
import { getActiveDevicePackage } from './tools/android.mjs';

export const DEFAULT_CONFIG = Object.freeze({
  maxSteps: 14,           // model calls per task
  maxToolCalls: 20,       // tool executions per task
  runBudgetMs: 110_000,   // active time per run segment (waiting for approval does not count)
  modelTimeoutMs: 25_000,
  modelRetries: 2,
  retryDelayMs: 500,
  approvalTtlMs: 5 * 60_000,
  maxHistoryMessages: 12,
  maxMessageChars: 4000,
  maxEvents: 120,
});

export const UNIFIED_TASK_STATES = Object.freeze([
  'pending',
  'running',
  'waiting_for_approval',
  'succeeded',
  'partially_succeeded',
  'failed',
  'blocked',
  'cancelled',
  'unverified',
]);

export function normalizeTaskState(status, canonicalStatus, receipts = []) {
  const effective = canonicalStatus || computeCanonicalOutcome(status, receipts);
  switch (effective) {
    case 'queued':
    case 'pending':
      return 'pending';
    case 'planning':
    case 'running':
    case 'verifying':
    case 'resuming':
      return 'running';
    case 'awaiting_approval':
    case 'waiting_for_approval':
      return 'waiting_for_approval';
    case 'succeeded':
    case 'completed':
      return 'succeeded';
    case 'partial':
    case 'partially_succeeded':
      return 'partially_succeeded';
    case 'blocked':
      return 'blocked';
    case 'cancelled':
      return 'cancelled';
    case 'unverified':
      return 'unverified';
    case 'failed':
    case 'timed_out':
    case 'expired':
    default:
      return 'failed';
  }
}

const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'timed_out', 'unverified', 'blocked', 'partial', 'expired']);
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (ms) => new Date(ms).toISOString();

function mapReceiptStatus(execStatus, result, tool) {
  if (execStatus === 'succeeded') {
    if (result?.verified === true) return 'verified';
    if (tool?.sideEffects) return 'unverified';
    return 'observed';
  }
  if (execStatus === 'unverified') return 'unverified';
  if (execStatus === 'denied' || execStatus === 'unavailable' || result?.error?.code === 'ACCESSIBILITY_REQUIRED') return 'blocked';
  if (execStatus === 'partial') return 'partial';
  return 'failed';
}

function nextActionForReceipt(status, result) {
  if (status === 'verified' || status === 'observed') return 'continue';
  if (status === 'blocked') return 'resolve_blocker';
  if (status === 'unverified') return 'observe_before_retry';
  if (status === 'partial') return 'resume_or_review';
  return result?.error?.retryable ? 'retry_allowed' : 'stop_or_replan';
}

function recoveryHintForReceipt(status, result) {
  const code = result?.error?.code || '';
  if (status === 'verified' || status === 'observed') return null;
  if (code === 'STALE_SNAPSHOT' || code === 'STALE_TARGET' || code === 'STALE_ELEMENT_REF') {
    return 'Re-read visible screen state with android.get_visible_state before retrying.';
  }
  if (code === 'BACKGROUND_SPEAKER_RESTRICTED') {
    return 'Privileged voice actions require the owner or explicit confirmation via EV UI / push-to-talk.';
  }
  if (status === 'unverified') return 'Observe resulting screen or state before retrying to avoid duplicate effects.';
  if (status === 'blocked') return 'Resolve the permission, connector, or policy blocker before trying again.';
  return result?.error?.retryable ? 'Safe to retry once after checking updated state.' : 'Do not blindly retry; explain failure or ask owner.';
}

function buildEvidenceRef(result) {
  if (!result || typeof result !== 'object') return null;
  const d = result.data && typeof result.data === 'object' ? result.data : null;
  const ref = {
    ...(d?.snapshotId ? { snapshotId: String(d.snapshotId).slice(0, 80) } : {}),
    ...(d?.postObservation?.snapshotId ? { postSnapshotId: String(d.postObservation.snapshotId).slice(0, 80) } : {}),
    ...(d?.packageName ? { packageName: String(d.packageName).slice(0, 120) } : {}),
    ...((result.commandId || d?.commandId) ? { commandId: String(result.commandId || d.commandId).slice(0, 80) } : {}),
    ...(result.verification ? { verification: redact(String(result.verification)).slice(0, 200) } : {}),
  };
  return Object.keys(ref).length ? ref : null;
}

function computeCanonicalOutcome(status, receipts = []) {
  if (status === 'cancelled') return 'cancelled';
  if (status === 'expired') return 'expired';
  if (status === 'timed_out' || status === 'failed') return 'failed';
  if (status === 'unverified') return 'unverified';
  if (status === 'blocked') return 'blocked';
  if (status === 'partial') return 'partial';
  if (status === 'completed') {
    const hasBlocked = receipts.some((r) => r.status === 'blocked');
    const hasVerified = receipts.some((r) => r.status === 'verified' || r.status === 'observed');
    const hasFailed = receipts.some((r) => r.status === 'failed');
    const hasUnverified = receipts.some((r) => r.status === 'unverified' || r.status === 'accepted');
    if (hasBlocked && !hasVerified) return 'blocked';
    if ((hasFailed || hasBlocked) && hasVerified) return 'partial';
    if (hasFailed && !hasVerified) return 'failed';
    if (hasUnverified) return 'unverified';
    return 'succeeded';
  }
  return status;
}

export class AgentEngine {
  #handles = new Map(); // taskId -> { abort: AbortController, cancelled: boolean }
  #subscribers = new Map(); // taskId -> Set<(view) => void>
  #fastFormatters = new Map(); // taskId -> (receipts, executions) => string

  constructor({
    registry, store, env = {}, toolEnv = {}, fetchImpl = globalThis.fetch, generate,
    getConnectors = null,
    now = () => Date.now(), sleep = defaultSleep, config = {}, logger = console, newId = () => crypto.randomUUID(),
  }) {
    this.registry = registry;
    this.store = store;
    this.env = env;           // engine-only (model key lives here, never given to tools)
    this.toolEnv = Object.freeze({ ...toolEnv }); // the only env tools can see
    this.fetchImpl = fetchImpl;
    this.generate = generate || createProviderChain({ env });
    this.getConnectors = typeof getConnectors === 'function' ? getConnectors : null;
    this.now = now;
    this.sleep = sleep;
    this.cfg = { ...DEFAULT_CONFIG, ...config };
    this.logger = logger;
    this.newId = newId;
  }

  subscribe(taskId, listener) {
    if (typeof listener !== 'function') return () => {};
    const set = this.#subscribers.get(taskId) ?? new Set();
    set.add(listener);
    this.#subscribers.set(taskId, set);
    return () => {
      const s = this.#subscribers.get(taskId);
      if (!s) return;
      s.delete(listener);
      if (!s.size) this.#subscribers.delete(taskId);
    };
  }

  #notifySubscribers(task) {
    const set = this.#subscribers.get(task?.id);
    if (!set?.size) return;
    this.view(task).then((view) => {
      for (const fn of [...set]) {
        try { fn(view); } catch { /* ignore subscriber errors */ }
      }
      if (TERMINAL.has(task.status)) this.#subscribers.delete(task.id);
    }).catch(() => {});
  }

  // ---------- public API ----------

  async startTask({ userId, text, history = [], profile = {}, context = {}, idempotencyKey = null } = {}) {
    const clean = String(text ?? '').trim();
    if (!clean) throw new AgentError('EMPTY_REQUEST', 'Tell me what you need.', { status: 400 });
    if (clean.length > this.cfg.maxMessageChars) throw new AgentError('REQUEST_TOO_LONG', `Requests are limited to ${this.cfg.maxMessageChars} characters.`, { status: 400 });

    const cleanIdem = typeof idempotencyKey === 'string' ? idempotencyKey.trim().slice(0, 128) : '';
    if (cleanIdem && typeof this.store.getTaskByIdempotencyKey === 'function') {
      const existing = await this.store.getTaskByIdempotencyKey(userId, cleanIdem);
      if (existing) return existing;
    }

    let memoryStatus = { available: true, enabled: true, degraded: false };
    let rawMemories = [];
    try {
      const memorySettings = typeof this.store.getMemorySettings === 'function'
        ? await this.store.getMemorySettings(userId)
        : { enabled: true };
      memoryStatus.enabled = memorySettings?.enabled !== false;
      rawMemories = memoryStatus.enabled ? await this.store.listMemories(userId) : [];
    } catch (error) {
      memoryStatus = {
        available: false,
        enabled: false,
        degraded: true,
        reason: 'Persistent memory is temporarily unavailable; continuing without stored memories.',
      };
      this.logger.warn?.('[agent] memory unavailable during startTask:', redact(String(error?.code || error?.message || 'unavailable')).slice(0, 120));
    }
    const rankedMemories = rankMemories(rawMemories, clean, { now: this.now(), limit: 20 });
    if (rankedMemories.length && typeof this.store.touchMemories === 'function') {
      try {
        await this.store.touchMemories(userId, rankedMemories.map((m) => m.id), this.now());
      } catch {
        // Non-fatal: ranking still succeeded; do not block the task if usage metadata write fails.
      }
    }
    const memories = rankedMemories.map((m) => `[${m.category || m.type || 'fact'}] ${m.text}`);
    let recentTasks = [];
    if (typeof this.store.listTasks === 'function') {
      try {
        const prior = await this.store.listTasks(userId, 4);
        recentTasks = prior.map((pt) => ({
          id: pt.id,
          text: pt.text,
          status: pt.status,
          canonicalStatus: pt.canonicalStatus || pt.status,
          taskState: pt.taskState || normalizeTaskState(pt.status, pt.canonicalStatus, pt.receipts),
          tools: [...new Set((pt.executions || []).map((e) => e.tool))],
        }));
      } catch {
        recentTasks = [];
      }
    }
    const activePkg = String(context?.activePackage || (await getActiveDevicePackage(userId, this.store, this.now())) || '').trim();
    let appNotes = [];
    if (activePkg && typeof this.store.listAppNotes === 'function') {
      try {
        const allNotes = await this.store.listAppNotes(userId);
        const lowPkg = activePkg.toLowerCase();
        appNotes = allNotes
          .filter((entry) => entry?.app && (lowPkg.includes(String(entry.app).toLowerCase()) || String(entry.app).toLowerCase().includes(lowPkg)))
          .flatMap((entry) => Array.isArray(entry.notes) ? entry.notes : []);
      } catch {
        appNotes = [];
      }
    }
    let notifications = [];
    if (typeof this.store.getNotificationSettings === 'function' && typeof this.store.listNotifications === 'function') {
      try {
        const nSettings = await this.store.getNotificationSettings(userId);
        if (nSettings?.enabled && nSettings?.allowContextRead) {
          notifications = await this.store.listNotifications(userId, 6);
        }
      } catch {
        notifications = [];
      }
    }
    const systemInstruction = buildAgentSystemPrompt({
      profile, context, memories, recentTasks, appNotes, notifications,
      unavailable: this.registry.unavailable(this.#toolContext({ userId })), now: this.now(),
    });
    const contents = this.#normalizeHistory(history);
    pushMerged(contents, 'user', clean);

    const t = iso(this.now());
    const task = {
      id: this.newId(), userId, status: 'queued', canonicalStatus: 'queued', taskState: 'pending',
      voiceAttribution: context?.voiceAttribution ?? null,
      idempotencyKey: cleanIdem || null,
      text: redact(clean, { numbers: true }).slice(0, 500),
      createdAt: t, updatedAt: t, startedAt: null, finishedAt: null,
      progress: { phase: 'queued', modelCalls: 0, maxSteps: this.cfg.maxSteps },
      stepPlan: [],
      checkpoint: { stepIndex: 0, phase: 'queued', operationId: null, remainingCount: 0, savedAt: t },
      receipts: [],
      clocks: { observationMs: 0, transportMs: 0, inferenceMs: 0, dispatchMs: 0, appResponseMs: 0, feedbackMs: 0, totalMs: 0 },
      memoryStatus,
      memoriesUsed: rankedMemories.map((m) => ({ id: m.id, type: m.type || 'fact', reason: m.whyUsed })),
      providerMeta: null,
      fastRoute: null,
      events: [], executions: [], pendingApprovalId: null, result: null, error: null,
      _internal: {
        systemInstruction, contents, queue: [], responseParts: [], modelCalls: 0, malformed: 0,
        completedOps: [], inFlightOp: null, sideEffectStarted: false,
        rawText: clean, context, fastMatched: false, fastFormatter: null, lastToolResults: [],
        typedLineGuard: new TypedLineGuard(), recentCallSignatures: [],
      },
    };
    await this.store.createTask(task);
    this.#event(task, 'task', 'Task created');
    if (memoryStatus.degraded) {
      this.#event(task, 'memory', 'Persistent memory unavailable; continuing without stored memories');
    }
    await this.store.saveTask(task);
    return task;
  }

  // Runs (or resumes) a task until it finishes, fails, or needs approval.
  async run(taskId, userId) {
    const task = await this.store.getTask(taskId, userId);
    if (!task) throw new AgentError('TASK_NOT_FOUND', 'Task not found.', { status: 404 });
    if (TERMINAL.has(task.status) || task.status === 'awaiting_approval') return task;
    if (this.#handles.has(task.id)) return task;
    return this.#drive(task);
  }

  // Records the user's decision. Fast; returns the task and a resume() that continues the loop.
  async resolveApproval({ approvalId, userId, decision }) {
    if (decision !== 'approve' && decision !== 'reject') throw new AgentError('INVALID_DECISION', 'Decision must be "approve" or "reject".', { status: 400 });
    const claim = await this.store.claimApproval(approvalId, userId, decision, this.now());
    if (!claim.ok && claim.code !== 'APPROVAL_EXPIRED') {
      throw new AgentError(claim.code, claim.code === 'APPROVAL_NOT_FOUND' ? 'Approval not found.' : 'This approval was already resolved.', { status: claim.code === 'APPROVAL_NOT_FOUND' ? 404 : 409 });
    }
    const approval = claim.approval;
    const task = await this.store.getTask(approval.taskId, userId);
    const head = task?._internal?.queue?.[0];
    if (!task || task.status !== 'awaiting_approval' || task.pendingApprovalId !== approval.id || !head) {
      throw new AgentError('TASK_NOT_AWAITING', 'That task is no longer waiting for approval.', { status: 409 });
    }
    if (!claim.ok) {
      await this.#respond(task, head, failResult(head.name, 'APPROVAL_EXPIRED', 'The approval window expired, so the action was not performed.'), { status: 'rejected' });
      this.#event(task, 'approval', 'Approval expired');
    } else if (decision === 'reject') {
      await this.#respond(task, head, failResult(head.name, 'USER_REJECTED', 'The user declined this action. Do not retry it; offer an alternative.'), { status: 'rejected' });
      this.#event(task, 'approval', 'User declined the action');
    } else {
      const binding = await verifyApprovalBinding(approval, {
        ownerId: userId,
        taskId: task.id,
        callId: head.callId,
        tool: head.name,
        args: head.args,
        target: head.target,
        now: this.now(),
      });
      if (!binding.ok) {
        await this.#respond(task, head, failResult(head.name, binding.code, 'The approval does not match the current action or arguments, so EV blocked execution.'), { status: 'rejected' });
        this.#event(task, 'approval', `Approval binding mismatch (${binding.code})`);
      } else {
        head.approved = true;
        head.approvalId = approval.id;
        this.#event(task, 'approval', 'User approved the action');
      }
    }
    task.pendingApprovalId = null;
    task.status = 'running';
    task.canonicalStatus = 'running';
    task.taskState = 'running';
    task.progress = { ...task.progress, phase: 'resuming' };
    await this.store.saveTask(task);
    return { task, resume: () => this.run(task.id, userId) };
  }

  async cancel(taskId, userId) {
    const task = await this.store.getTask(taskId, userId);
    if (!task || task.userId !== userId) throw new AgentError('TASK_NOT_FOUND', 'Task not found.', { status: 404 });
    if (TERMINAL.has(task.status)) return task;
    const h = this.#handles.get(taskId);
    if (h) { h.cancelled = true; h.abort.abort(new AgentError('CANCELLED', 'The task was cancelled.')); }
    const queued = task._internal?.queue;
    if (Array.isArray(queued) && queued.length) {
      const nowIso = iso(this.now());
      task.receipts ??= [];
      for (const q of queued) {
        task.receipts.push({
          taskId: task.id,
          stepId: q.callId,
          toolId: q.name,
          operationId: q.operationId || q.callId,
          status: 'failed',
          summary: `${q.name} cancelled before dispatch`,
          evidenceRef: null,
          startedAt: nowIso,
          completedAt: nowIso,
          retryable: false,
          errorCode: 'CANCELLED',
          nextAction: 'new_task_required',
        });
      }
      task._internal.queue = [];
    }
    await this.store.expireApprovalsForTask(taskId, 'cancelled', userId);
    await this.#finish(task, 'cancelled', { result: { text: 'Task cancelled.' } });
    return task;
  }

  // Task as returned to clients: no internal model transcript, approval details inlined.
  async view(task) {
    const { _internal, ...pub } = task;
    pub.canonicalStatus = pub.canonicalStatus || computeCanonicalOutcome(pub.status, pub.receipts);
    pub.taskState = normalizeTaskState(pub.status, pub.canonicalStatus, pub.receipts);
    pub.receipts = Array.isArray(pub.receipts) ? pub.receipts : [];
    pub.stepPlan = Array.isArray(pub.stepPlan) ? pub.stepPlan : [];
    if (task.status === 'awaiting_approval' && task.pendingApprovalId) {
      const a = await this.store.getApproval(task.pendingApprovalId, task.userId);
      if (a) pub.pendingApproval = { id: a.id, tool: a.tool, summary: a.summary, category: a.category, reason: a.reason, args: a.argsPreview, target: a.target ?? null, digest: a.digest ?? null, expiresAt: iso(a.expiresAt) };
    }
    return pub;
  }

  // ---------- main loop ----------

  async #drive(task) {
    const h = { abort: new AbortController(), cancelled: false };
    this.#handles.set(task.id, h);
    const deadline = this.now() + this.cfg.runBudgetMs;
    const st = task._internal;
    try {
      task.status = 'running';
      task.canonicalStatus = 'planning';
      task.taskState = 'running';
      task.startedAt ??= iso(this.now());
      await this.store.saveTask(task);

      for (;;) {
        const stop = this.#checkpoint(h, deadline);
        if (stop) return await this.#finishStopped(task, stop);

        if (!st.queue.length && st.modelCalls === 0 && !st.fastMatched) {
          st.fastMatched = true;
          const fast = matchFastCommand(st.rawText, {
            context: st.context,
            registry: this.registry,
            toolContext: this.#toolContext(task, h),
          });
          if (fast) {
            task.fastRoute = fast.route;
            st.fastFormat = fast.route;
            if (typeof fast.formatResult === 'function') this.#fastFormatters.set(task.id, fast.formatResult);
            st.queue = fast.calls.map((c, i) => ({
              callId: `${task.id.slice(0, 8)}-fast-${i}`,
              operationId: `${task.id}:fast:${i}`,
              name: c.name,
              modelName: c.name,
              args: c.args,
              target: extractActionTarget(c.name, c.args),
            }));
            task.stepPlan = st.queue.map((c, idx) => ({
              stepId: c.callId, operationId: c.operationId, order: idx + 1, tool: c.name, status: 'queued',
            }));
            this.#event(task, 'router', `Fast route: ${fast.route}`);
          }
        }

        if (st.queue.length) {
          const outcome = await this.#processQueue(task, h, deadline);
          if (outcome === 'awaiting_approval') return task;
          if (outcome === 'cancelled' || outcome === 'timed_out') return await this.#finishStopped(task, outcome);
        }
        if (st.fastFormat && !st.queue.length && st.modelCalls === 0) {
          const formatter = this.#fastFormatters.get(task.id);
          this.#fastFormatters.delete(task.id);
          const text = typeof formatter === 'function'
            ? formatter(task.receipts, st.lastToolResults)
            : (task.receipts?.[0]?.summary || 'The action outcome could not be verified because no receipt was recorded.');
          return await this.#finish(task, 'completed', { result: { text, fastRoute: st.fastFormat } });
        }
        // Commit buffered observations as ONE user turn once every call of the model turn is answered.
        // (Also covers rejection/expiry, where resolveApproval answers the last pending call itself.)
        if (!st.queue.length && st.responseParts.length) {
          const stop2 = this.#checkpoint(h, deadline);
          if (stop2) return await this.#finishStopped(task, stop2);
          st.contents.push({ role: 'user', parts: st.responseParts });
          st.responseParts = [];
          await this.store.saveTask(task);
        }

        if (st.modelCalls >= this.cfg.maxSteps) {
          return await this.#fail(task, 'STEP_LIMIT', `I stopped after ${this.cfg.maxSteps} steps without finishing. Try a smaller request.`);
        }

        const inferStart = this.now();
        const resp = await this.#callModel(task, h, deadline);
        task.clocks ??= { observationMs: 0, transportMs: 0, inferenceMs: 0, dispatchMs: 0, appResponseMs: 0, feedbackMs: 0, totalMs: 0 };
        task.clocks.inferenceMs += Math.max(0, this.now() - inferStart);
        if (resp.provider || resp.model) {
          task.providerMeta = { provider: resp.provider || 'gemini', model: resp.model || DEFAULT_MODEL, fallbackUsed: Boolean(resp.fallbackUsed) };
        }
        st.modelCalls += 1;
        task.progress = { ...task.progress, modelCalls: st.modelCalls };

        if (resp.malformed) {
          st.malformed += 1;
          this.#event(task, 'model', 'Model produced a malformed tool call; retrying');
          if (st.malformed > 2) return await this.#fail(task, 'MODEL_MALFORMED_CALL', 'The AI produced invalid tool calls repeatedly.');
          continue;
        }
        if (resp.content) st.contents.push(resp.content);

        if (!resp.functionCalls.length) {
          if (!resp.text) return await this.#fail(task, 'EMPTY_RESPONSE', 'The AI returned an empty answer.');
          return await this.#finish(task, 'completed', { result: { text: resp.text } });
        }
        st.queue = resp.functionCalls.map((c, i) => {
          const toolName = this.registry.toolNameForModel(c.name) ?? c.name;
          const callId = `${task.id.slice(0, 8)}-${st.modelCalls}-${i}`;
          return {
            callId,
            operationId: `${task.id}:${st.modelCalls}:${i}`,
            name: toolName,
            modelName: c.name,
            args: c.args,
            target: extractActionTarget(toolName, c.args),
            geminiId: c.id,
          };
        });
        task.stepPlan = st.queue.map((c, idx) => ({
          stepId: c.callId,
          operationId: c.operationId,
          order: idx + 1,
          tool: c.name,
          status: 'queued',
        }));
        st.responseParts = [];
        this.#saveCheckpoint(task, 'planned', null);
        this.#event(task, 'model', `Plan: ${st.queue.map((c) => c.name).join(', ')}`);
      }
    } catch (e) {
      if (h.cancelled) return await this.#finishStopped(task, 'cancelled');
      if (e instanceof AgentError && e.code === 'DEADLINE') return await this.#finishStopped(task, 'timed_out');
      if (e instanceof AgentError) return await this.#fail(task, e.code, e.message, e.details);
      this.logger.error?.('[agent] unexpected error:', redact(String(e?.stack || e)));
      return await this.#fail(task, 'INTERNAL_ERROR', 'Something went wrong inside the agent.');
    } finally {
      this.#handles.delete(task.id);
    }
  }

  async #callModel(task, h, deadline) {
    const st = task._internal;
    for (let attempt = 0; ; attempt++) {
      const remaining = deadline - this.now();
      if (remaining <= 0) throw new AgentError('DEADLINE', 'Out of time.');
      try {
        this.#progress(task, 'thinking');
        const tools = this.registry.declarations(this.#toolContext(task, h));
        const resp = await this.generate({
          apiKey: this.env.GEMINI_API_KEY, model: this.env.GEMINI_MODEL || DEFAULT_MODEL,
          systemInstruction: st.systemInstruction, contents: st.contents, tools, fetchImpl: this.fetchImpl,
          timeoutMs: Math.min(this.cfg.modelTimeoutMs, remaining), signal: h.abort.signal,
        }, { canFallback: !st.sideEffectStarted });
        if (h.cancelled) throw new AgentError('CANCELLED', 'The task was cancelled.');
        return resp;
      } catch (e) {
        if (h.cancelled) throw new AgentError('CANCELLED', 'The task was cancelled.');
        if (e instanceof AgentError && e.retryable && attempt < this.cfg.modelRetries) {
          this.#event(task, 'model', `AI service error (${e.code}); retrying`);
          await this.sleep(this.cfg.retryDelayMs * 2 ** attempt);
          continue;
        }
        throw e;
      }
    }
  }

  async #processQueue(task, h, deadline) {
    const st = task._internal;
    while (st.queue.length) {
      const stop = this.#checkpoint(h, deadline);
      if (stop) return stop;
      const call = st.queue[0];

      if (task.executions.length >= this.cfg.maxToolCalls) {
        await this.#respond(task, call, failResult(call.name, 'TOOL_BUDGET_EXHAUSTED', 'Tool-call limit reached for this task. Summarize what you have.'), { status: 'rejected' });
        continue;
      }
      const tool = this.registry.get(call.name);
      if (!tool) {
        await this.#respond(task, call, failResult(call.name, 'UNKNOWN_TOOL', `There is no tool named "${call.name}". Use only the tools you were given.`), { status: 'invalid' });
        continue;
      }
      const v = this.registry.validateArgs(call.name, call.args);
      if (!v.ok) {
        await this.#respond(task, call, failResult(call.name, 'INVALID_ARGUMENTS', v.errors.join('; ')), { status: 'invalid' });
        continue;
      }
      call.args = v.value;
      const tctx = this.#toolContext(task, h, call.operationId);
      const voiceAttr = task._internal?.context?.voiceAttribution;
      const isBackgroundSpeaker = task._internal?.context?.voice === true && voiceAttr?.speaker === 'background_speaker';
      if (isBackgroundSpeaker && (tool.sideEffects || tool.permission === 'confirm')) {
        await this.#respond(task, call, failResult(
          call.name,
          'BACKGROUND_SPEAKER_RESTRICTED',
          'Background speech cannot execute privileged or side-effecting commands without owner confirmation.',
        ), { status: 'denied', tool });
        this.#event(task, 'voice_policy', `Blocked ${call.name}: background speaker`);
        continue;
      }
      const avail = this.registry.availability(tool, tctx);
      if (!avail.available) {
        await this.#respond(task, call, failResult(call.name, 'TOOL_UNAVAILABLE', avail.reason || 'Tool unavailable.'), { status: 'unavailable' });
        continue;
      }
      const verdict = evaluate(tool, call.args, tctx);
      if (verdict.decision === 'deny') {
        await this.#respond(task, call, failResult(call.name, 'POLICY_DENIED', verdict.reason || 'Blocked by policy.'), { status: 'denied' });
        this.#event(task, 'policy', `Blocked ${call.name}: ${verdict.category}`);
        continue;
      }
      if (verdict.decision === 'confirm' && !call.approved) {
        const approval = await this.#requestApproval(task, call, verdict);
        task.status = 'awaiting_approval';
        task.canonicalStatus = 'awaiting_approval';
        task.taskState = 'waiting_for_approval';
        task.pendingApprovalId = approval.id;
        task.progress = { ...task.progress, phase: 'awaiting_approval' };
        this.#saveCheckpoint(task, 'awaiting_approval', call.operationId);
        this.#event(task, 'approval', `Waiting for approval: ${approval.summary}`);
        await this.store.saveTask(task);
        return 'awaiting_approval';
      }

      st.completedOps ??= [];
      if (st.completedOps.includes(call.operationId)) {
        await this.#respond(task, call, failResult(call.name, 'DUPLICATE_OPERATION', 'This operation was already completed and will not be replayed.'), { status: 'failed', sideEffects: tool.sideEffects });
        continue;
      }

      st.actionFingerprints ??= [];
      const fingerprint = tool.sideEffects
        ? crypto.createHash('sha256').update(JSON.stringify([task.id, call.name, canonicalizeValue(call.args ?? {})])).digest('hex')
        : null;
      if (fingerprint && st.actionFingerprints.includes(fingerprint)) {
        await this.#respond(task, call, failResult(call.name, 'DUPLICATE_ACTION_BLOCKED', 'EV blocked a repeated side-effecting action with identical arguments in this task. Review the earlier action before continuing.'), { status: 'failed', sideEffects: true });
        this.#event(task, 'policy', `Blocked duplicate side effect: ${call.name}`);
        continue;
      }

      this.#progress(task, 'running_tool', call.name);
      task.canonicalStatus = 'running';
      task.taskState = 'running';
      const startedAt = this.now();
      const callSig = `${call.name}:${JSON.stringify(canonicalizeValue(call.args ?? {}))}`;
      st.recentCallSignatures ??= [];
      const repeatCount = st.recentCallSignatures.filter((s) => s === callSig).length;
      if (repeatCount >= 2 && call.name !== 'android.get_visible_state' && call.name !== 'android.capture_screen') {
        await this.#respond(task, call, failResult(call.name, 'REPEATED_ACTION_BLOCKED', 'This exact action was already tried twice without progress. Observe the screen or try a different step, or stop and explain what failed.'), { status: 'failed' });
        continue;
      }
      st.recentCallSignatures.push(callSig);
      if (st.recentCallSignatures.length > 8) st.recentCallSignatures.shift();

      if (fingerprint) st.actionFingerprints.push(fingerprint);
      if (tool.sideEffects) st.sideEffectStarted = true;
      st.inFlightOp = { operationId: call.operationId, stepId: call.callId, tool: call.name, sideEffects: !!tool.sideEffects, startedAt: iso(startedAt) };
      this.#saveCheckpoint(task, 'running_tool', call.operationId);
      await this.store.saveTask(task);
      this.#event(task, 'tool', `Running ${call.name}`);
      const result = await this.registry.execute(call.name, call.args, tctx);
      // If a side-effecting tool definitively failed BEFORE acting (e.g. stale snapshot or missing permission),
      // release its dedup fingerprint so the agent can recover after re-observing or fixing the blocker.
      const PRE_EFFECT_FAILURE_CODES = new Set([
        'STALE_SNAPSHOT', 'STALE_TARGET', 'STALE_ELEMENT_REF', 'ACCESSIBILITY_REQUIRED',
        'ANDROID_DEVICE_OFFLINE', 'TOOL_UNAVAILABLE', 'INVALID_ARGUMENTS', 'POLICY_DENIED',
        'SENSITIVE_TARGET', 'SENSITIVE_SCREEN_BLOCKED', 'APP_NOT_FOUND', 'APP_UNAVAILABLE', 'APP_AMBIGUOUS',
        'SCREEN_CAPTURE_DISABLED', 'USER_STOPPED', 'USER_DECLINED', 'BUSY',
      ]);
      if (fingerprint && !result.ok && PRE_EFFECT_FAILURE_CODES.has(result.error?.code)) {
        st.actionFingerprints = st.actionFingerprints.filter((fp) => fp !== fingerprint);
      }
      const execElapsed = Math.max(0, this.now() - startedAt);
      task.clocks ??= { observationMs: 0, transportMs: 0, inferenceMs: 0, dispatchMs: 0, appResponseMs: 0, feedbackMs: 0, totalMs: 0 };
      if (call.name === 'android.get_visible_state' || call.name === 'android.capture_screen') {
        task.clocks.observationMs += execElapsed;
      } else if (call.name.startsWith('android.') || call.name === 'youtube.workflow') {
        task.clocks.appResponseMs += execElapsed;
      } else {
        task.clocks.dispatchMs += execElapsed;
      }
      st.inFlightOp = null;
      st.completedOps.push(call.operationId);
      st.lastToolResults ??= [];
      st.lastToolResults.push(result);
      if (h.cancelled) return 'cancelled';

      task.canonicalStatus = 'verifying';
      let status = result.ok ? 'succeeded' : result.error?.code === 'TIMEOUT' ? 'timeout' : 'failed';
      if (result.ok && tool.sideEffects && result.verified !== true) { status = 'unverified'; result.verified = false; }
      await this.#respond(task, call, result, { status, startedAt, sideEffects: tool.sideEffects, tool });
      // The owner said no on the phone: end the task rather than let the model try another way.
      if (['USER_STOPPED', 'USER_DECLINED'].includes(result.error?.code)) { h.cancelled = true; return 'cancelled'; }
    }
    return 'done';
  }

  // ---------- helpers ----------

  async #respond(task, call, result, meta = {}) {
    const st = task._internal;
    if (st?.queue?.length && st.queue[0]?.callId === call.callId) st.queue.shift();
    else if (st?.queue?.length) st.queue.shift();
    let ephemeralScreenshot = null;
    let cleanData = result.data ?? null;
    if (cleanData && typeof cleanData === 'object' && typeof cleanData._ephemeralScreenshotBase64 === 'string') {
      ephemeralScreenshot = cleanData._ephemeralScreenshotBase64;
      const { _ephemeralScreenshotBase64, ...rest } = cleanData;
      cleanData = rest;
      result = { ...result, data: cleanData };
    }
    const payload = {
      ok: !!result.ok, tool: call.name, verified: result.verified ?? null, verification: result.verification ?? null,
      error: result.error ?? null, untrusted_data: cleanData,
    };
    if (meta.sideEffects) payload.note = 'This action counts as done only if ok is true and verified is true.';
    st?.responseParts?.push({ functionResponse: { name: call.modelName ?? call.name, ...(call.geminiId ? { id: call.geminiId } : {}), response: JSON.parse(JSON.stringify(payload)) } });
    if (ephemeralScreenshot) {
      st?.responseParts?.push({ inlineData: { mimeType: 'image/jpeg', data: ephemeralScreenshot } });
    }

    const started = meta.startedAt ?? this.now();
    const finishedMs = this.now();
    const execStatus = meta.status ?? (result.ok ? 'succeeded' : 'failed');
    const receiptStatus = mapReceiptStatus(execStatus, result, meta.tool);
    const receipt = {
      taskId: task.id,
      stepId: call.callId,
      toolId: call.name,
      operationId: call.operationId || call.callId,
      status: receiptStatus,
      summary: redact(String(result.verification || result.error?.message || `${call.name}: ${receiptStatus}`)).slice(0, 300),
      evidenceRef: buildEvidenceRef(result),
      startedAt: iso(started),
      completedAt: iso(finishedMs),
      retryable: Boolean(result.error?.retryable),
      errorCode: result.error?.code ?? null,
      nextAction: nextActionForReceipt(receiptStatus, result),
      expectedOutcome: meta.tool?.sideEffects ? 'verified_state_change' : 'observed_data',
      observedOutcome: receiptStatus,
      recoveryHint: recoveryHintForReceipt(receiptStatus, result),
    };
    task.receipts ??= [];
    task.receipts.push(receipt);
    if (Array.isArray(task.stepPlan)) {
      const stepItem = task.stepPlan.find((s) => s.stepId === call.callId);
      if (stepItem) stepItem.status = receiptStatus;
    }
    task.executions.push({
      id: call.callId, operationId: receipt.operationId, tool: call.name, status: execStatus, receiptStatus, ok: !!result.ok,
      verified: result.verified ?? null, sideEffects: !!meta.sideEffects,
      args: argsPreview(call.args, call.name), error: result.error ? { code: result.error.code, message: redact(String(result.error.message || '')).slice(0, 300) } : null,
      startedAt: iso(started), finishedAt: iso(finishedMs), durationMs: Math.max(0, finishedMs - started), approvalId: call.approvalId ?? null,
    });
    this.#saveCheckpoint(task, 'step_completed', receipt.operationId);
    this.#event(task, 'tool', `${call.name}: ${execStatus}`);
    await this.store.saveTask(task);
  }

  async #requestApproval(task, call, verdict) {
    const expiresAt = this.now() + this.cfg.approvalTtlMs;
    const target = verdict.target ?? call.target ?? extractActionTarget(call.name, call.args);
    const digest = await computeApprovalDigest({
      ownerId: task.userId,
      taskId: task.id,
      callId: call.callId,
      tool: call.name,
      args: call.args,
      target,
      expiresAt,
    });
    const approval = {
      id: this.newId(), taskId: task.id, userId: task.userId, callId: call.callId, operationId: call.operationId || call.callId,
      tool: call.name, target, digest,
      summary: redact(verdict.summary || `Run ${call.name}`), category: verdict.category, reason: verdict.reason,
      argsPreview: argsPreview(call.args, call.name), status: 'pending', createdAt: iso(this.now()),
      expiresAt, decidedAt: null,
    };
    await this.store.createApproval(approval);
    return approval;
  }

  #saveCheckpoint(task, phase, operationId) {
    task.checkpoint = {
      stepIndex: (task.executions?.length || 0),
      phase,
      operationId,
      remainingCount: task._internal?.queue?.length || 0,
      savedAt: iso(this.now()),
    };
  }

  #checkpoint(h, deadline) {
    if (h.cancelled) return 'cancelled';
    if (this.now() > deadline) return 'timed_out';
    return null;
  }

  async #finishStopped(task, reason) {
    if (TERMINAL.has(task.status)) return task;
    if (reason === 'cancelled') return this.#finish(task, 'cancelled', { result: { text: 'Task cancelled.' } });
    return this.#finish(task, 'timed_out', { error: { code: 'TASK_TIMEOUT', message: 'The task ran out of time before finishing.' } });
  }

  async #fail(task, code, message, details) {
    if (details) this.logger.warn?.('[agent] task failed', task.id, code, redact(JSON.stringify(details)));
    return this.#finish(task, 'failed', { error: { code, message: redact(message) } });
  }

  async #finish(task, status, { result = null, error = null } = {}) {
    if (TERMINAL.has(task.status)) return task;
    const done = task.executions;
    task.status = status;
    task.canonicalStatus = computeCanonicalOutcome(status, task.receipts);
    task.taskState = normalizeTaskState(status, task.canonicalStatus, task.receipts);
    task.finishedAt = iso(this.now());
    task.pendingApprovalId = null;
    task.progress = { ...task.progress, phase: status };
    task.error = error;
    task.result = result && {
      ...result,
      canonicalStatus: task.canonicalStatus,
      taskState: task.taskState,
      toolsUsed: [...new Set(done.map((e) => e.tool))],
      unverifiedActions: done.filter((e) => e.status === 'unverified').map((e) => ({ id: e.id, tool: e.tool })),
      failedActions: done.filter((e) => ['failed', 'timeout', 'denied', 'rejected'].includes(e.status)).map((e) => ({ id: e.id, tool: e.tool, code: e.error?.code ?? e.status })),
    };
    const finishStart = this.now();
    this.#fastFormatters.delete(task.id);
    task._internal = null; // free the model transcript
    this.#event(task, 'task', `Task ${status} (${task.canonicalStatus})`);
    await this.store.expireApprovalsForTask(task.id, status === 'cancelled' ? 'cancelled' : 'expired', task.userId);
    if (task.clocks) {
      task.clocks.feedbackMs = Math.max(0, this.now() - finishStart);
      const startedMs = task.startedAt ? Date.parse(task.startedAt) : Date.parse(task.createdAt);
      task.clocks.totalMs = Number.isFinite(startedMs) ? Math.max(0, this.now() - startedMs) : 0;
    }
    await this.store.saveTask(task);
    this.#notifySubscribers(task);
    return task;
  }

  #toolContext(task, h, operationId = null) {
    const userId = task?.userId || task;
    return {
      userId, taskId: task?.id, ...(operationId ? { operationId } : {}),
      env: this.toolEnv, fetch: this.fetchImpl, store: this.store,
      signal: h?.abort.signal, now: this.now,
      typedLineGuard: task?._internal?.typedLineGuard,
      connectors: this.getConnectors ? this.getConnectors() : {},
    };
  }

  #progress(task, phase, detail) {
    task.progress = { ...task.progress, phase, detail: detail ?? null };
    this.#notifySubscribers(task);
  }

  #event(task, kind, message) {
    task.events.push({ at: iso(this.now()), kind, message: redact(message).slice(0, 300) });
    if (task.events.length > this.cfg.maxEvents) task.events.splice(0, task.events.length - this.cfg.maxEvents);
    this.#notifySubscribers(task);
  }

  #normalizeHistory(history) {
    const out = [];
    for (const m of (Array.isArray(history) ? history : []).slice(-this.cfg.maxHistoryMessages)) {
      if (!m || typeof m !== 'object') continue;
      const role = m.role === 'user' ? 'user' : (m.role === 'model' || m.role === 'assistant') ? 'model' : null;
      const text = typeof m.text === 'string' ? m.text.trim().slice(0, this.cfg.maxMessageChars) : '';
      if (role && text) pushMerged(out, role, text);
    }
    while (out.length && out[0].role !== 'user') out.shift();
    return out;
  }
}

function pushMerged(contents, role, text) {
  const last = contents[contents.length - 1];
  if (last && last.role === role) last.parts[0].text += `\n\n${text}`;
  else contents.push({ role, parts: [{ text }] });
}

function failResult(tool, code, message) {
  return { tool, ok: false, error: { code, message, retryable: false }, verified: null, data: null };
}

function argsPreview(args, toolName) {
  if (toolName === 'android.type_text') {
    args = { target: args?.target, text: '[not stored]' };
  } else if (toolName === 'android.search_in_app') {
    args = { ...args, query: '[not stored]' };
  }
  let s;
  try { s = JSON.stringify(redactDeep(args, { numbers: true })); } catch { s = '{}'; }
  return s.length > 600 ? `${s.slice(0, 600)}…` : s;
}
