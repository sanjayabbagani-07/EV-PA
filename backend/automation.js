const crypto = require('node:crypto');

const workflows = new Map();
const providers = { whatsapp: 'not_connected', email: 'not_connected', calendar: 'not_connected', tasks: 'not_connected' };
function id(prefix = 'wf') { return `${prefix}_${crypto.randomBytes(8).toString('hex')}`; }
function providerFor(text) {
  if (/whatsapp|message|reply|send .*msg/i.test(text)) return 'whatsapp';
  if (/email|mail|gmail|outlook/i.test(text)) return 'email';
  if (/calendar|meeting|schedule|event/i.test(text)) return 'calendar';
  if (/reminder|task|todo/i.test(text)) return 'tasks';
  return null;
}
function parse(text = '') {
  const value = String(text).trim();
  if (!value) return { ok: false, code: 'EMPTY_COMMAND', message: 'Command text is required.' };
  const provider = providerFor(value);
  const reminder = /remind(?:er)?|task|todo/i.test(value);
  const draft = /\bdraft\b/i.test(value) && !/\bsend\b|\breply\b/i.test(value);
  const destructive = /\bsend\b|\breply\b|\bdelete\b|\bcancel\b|\bschedule\b|\bcreate\b|\badd\b/i.test(value);
  const steps = /\bthen\b|\bafter that\b|\bnext\b|multi[- ]?step|workflow/i.test(value)
    ? value.split(/\bthen\b|\bafter that\b|\bnext\b/i).map((s) => s.trim()).filter(Boolean).map((command, index) => ({ id: id('step'), order: index + 1, command, status: 'pending' }))
    : [{ id: id('step'), order: 1, command: value, status: 'pending' }];
  const kind = reminder ? 'reminder' : draft ? 'draft' : provider ? 'provider_action' : 'workflow';
  return { ok: true, kind, provider, draft, requiresConfirmation: Boolean(destructive || provider || reminder), explicitAction: true, steps };
}
function preview(text) {
  const parsed = parse(text);
  if (!parsed.ok) return parsed;
  const workflow = { id: id(), createdAt: new Date().toISOString(), status: 'preview', ...parsed, audit: [{ event: 'previewed', at: new Date().toISOString() }] };
  workflows.set(workflow.id, workflow);
  return { ok: true, workflow, message: workflow.requiresConfirmation ? 'Preview ready. Nothing was executed. Confirmation is required.' : 'Preview ready. Nothing was executed.' };
}
function get(idValue) { return workflows.get(idValue) || null; }
function cancel(idValue) { const w = get(idValue); if (!w) return { ok: false, code: 'WORKFLOW_NOT_FOUND', message: 'Workflow was not found.' }; if (['executed', 'cancelled'].includes(w.status)) return { ok: false, code: 'WORKFLOW_NOT_ACTIVE', message: `Workflow is already ${w.status}.` }; w.status = 'cancelled'; w.audit.push({ event: 'cancelled', at: new Date().toISOString() }); return { ok: true, workflow: w, message: 'Workflow cancelled. Nothing was executed.' }; }
function approve(idValue) { const w = get(idValue); if (!w) return { ok: false, code: 'WORKFLOW_NOT_FOUND', message: 'Workflow was not found.' }; if (w.status !== 'preview') return { ok: false, code: 'CONFIRMATION_INVALID', message: 'Only a preview can be confirmed.' }; w.status = 'approved'; w.audit.push({ event: 'approved', at: new Date().toISOString() }); if (w.provider && providers[w.provider] !== 'connected') { w.status = 'blocked'; w.blockedReason = `${w.provider} connector is ${providers[w.provider] || 'not_connected'}.`; return { ok: true, executed: false, blocked: true, workflow: w, message: `Approved, but not executed: ${w.provider} connector is not connected. No external action occurred.` }; } return { ok: true, executed: false, blocked: true, workflow: w, message: 'Approved, but execution is unavailable in this credential-free scaffold. No external action occurred.' }; }
function undo(idValue) { const w = get(idValue); if (!w) return { ok: false, code: 'WORKFLOW_NOT_FOUND', message: 'Workflow was not found.' }; if (w.status === 'executed') return { ok: false, code: 'UNDO_UNSUPPORTED', message: 'This action cannot be undone automatically.' }; return cancel(idValue); }
function list() { return [...workflows.values()].map((w) => ({ id: w.id, status: w.status, kind: w.kind, provider: w.provider, createdAt: w.createdAt })); }

// ---------- Durable timezone-aware scheduler & routine engine ----------

function validateTimeZone(tz) {
  const clean = typeof tz === 'string' && tz.trim() ? tz.trim() : 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: clean });
    return clean;
  } catch {
    throw new Error(`Invalid IANA time zone: ${clean}`);
  }
}

function zonedWallParts(utcMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(utcMs));
  const map = {};
  for (const p of parts) map[p.type] = Number(p.value);
  return map;
}

// Resolves YYYY-MM-DD + HH:MM in an IANA timezone to the corresponding UTC timestamp (DST-aware).
function wallTimeToUtcMs({ year, month, day, hour, minute }, timeZone) {
  let guess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  for (let i = 0; i < 4; i++) {
    const actual = zonedWallParts(guess, timeZone);
    const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second || 0, 0);
    const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
    const diff = targetAsUtc - actualAsUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

function computeNextDailyRunMs(timeOfDay, timeZone, afterMs) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(timeOfDay || '').trim());
  if (!m) throw new Error('timeOfDay must be HH:MM (24-hour)');
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) throw new Error('Invalid HH:MM timeOfDay');
  const local = zonedWallParts(afterMs, timeZone);
  let candidate = wallTimeToUtcMs({ year: local.year, month: local.month, day: local.day, hour, minute }, timeZone);
  if (candidate <= afterMs) {
    const nextDay = new Date(Date.UTC(local.year, local.month - 1, local.day + 1));
    candidate = wallTimeToUtcMs({
      year: nextDay.getUTCFullYear(),
      month: nextDay.getUTCMonth() + 1,
      day: nextDay.getUTCDate(),
      hour,
      minute,
    }, timeZone);
  }
  return candidate;
}

function computeNextRunAt(schedule, fromMs) {
  if (schedule.kind === 'once') {
    const ts = Date.parse(schedule.runAt);
    if (!Number.isFinite(ts)) throw new Error('runAt must be an ISO timestamp');
    return ts > fromMs ? ts : null;
  }
  if (schedule.kind === 'interval') {
    const intervalMs = Number(schedule.intervalMs);
    if (!Number.isFinite(intervalMs) || intervalMs < 60_000) throw new Error('intervalMs must be >= 60000');
    const base = schedule.lastRunAt ? Date.parse(schedule.lastRunAt) : fromMs;
    let next = base + intervalMs;
    while (next <= fromMs) next += intervalMs;
    return next;
  }
  if (schedule.kind === 'daily') {
    return computeNextDailyRunMs(schedule.timeOfDay, schedule.timeZone || 'UTC', fromMs);
  }
  throw new Error(`Unsupported schedule kind: ${schedule.kind}`);
}

function createScheduler({ store, executeTask, now = () => Date.now() }) {
  async function createSchedule({
    userId, title, prompt, kind = 'daily', timeZone = 'UTC', timeOfDay = '09:00',
    intervalMs = null, runAt = null, safeRetry = false, maxRetries = 2, notifyOnRun = false,
  }) {
    const tz = validateTimeZone(timeZone);
    const cleanTitle = String(title || '').trim().slice(0, 120);
    const cleanPrompt = String(prompt || '').trim().slice(0, 1000);
    if (!cleanTitle || !cleanPrompt) throw new Error('title and prompt are required');
    const nowMs = now();
    const draft = {
      id: crypto.randomUUID(),
      userId,
      title: cleanTitle,
      prompt: cleanPrompt,
      kind,
      timeZone: tz,
      timeOfDay: kind === 'daily' ? timeOfDay : null,
      intervalMs: kind === 'interval' ? Number(intervalMs) : null,
      runAt: kind === 'once' ? runAt : null,
      status: 'active',
      safeRetry: Boolean(safeRetry),
      maxRetries: Math.min(3, Math.max(0, Number(maxRetries) || 0)),
      retryCount: 0,
      notifyOnRun: Boolean(notifyOnRun),
      missedRunsCount: 0,
      lastMissedAt: null,
      lastRunAt: null,
      nextRunAt: null,
      createdAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
    };
    const nextMs = kind === 'once' ? Date.parse(runAt) : computeNextRunAt(draft, nowMs);
    if (!Number.isFinite(nextMs)) throw new Error('Could not compute valid nextRunAt');
    draft.nextRunAt = new Date(nextMs).toISOString();
    return store.createSchedule(draft);
  }

  async function setStatus(userId, scheduleId, status) {
    const s = await store.getSchedule(scheduleId, userId);
    if (!s) return null;
    if (s.status === 'cancelled' || s.status === 'completed') return s;
    s.status = status;
    if (status === 'active') {
      const nextMs = computeNextRunAt(s, now());
      s.nextRunAt = nextMs ? new Date(nextMs).toISOString() : null;
    }
    return store.saveSchedule(s);
  }

  async function tick({ userId } = {}) {
    const nowMs = now();
    const schedules = await store.listSchedules(userId);
    const results = [];
    for (const s of schedules) {
      if (s.status !== 'active' || !s.nextRunAt) continue;
      const dueMs = Date.parse(s.nextRunAt);
      if (!Number.isFinite(dueMs) || dueMs > nowMs) continue;

      // Detect missed slots when overdue by more than one interval/day without duplicating side effects.
      let missedNow = 0;
      if (s.kind === 'interval' && s.intervalMs > 0) {
        missedNow = Math.max(0, Math.floor((nowMs - dueMs) / s.intervalMs));
      } else if (s.kind === 'daily' && nowMs - dueMs > 24 * 3600 * 1000) {
        missedNow = Math.floor((nowMs - dueMs) / (24 * 3600 * 1000));
      }
      if (missedNow > 0) {
        s.missedRunsCount = (s.missedRunsCount || 0) + missedNow;
        s.lastMissedAt = new Date(nowMs).toISOString();
      }

      const scheduledSlot = s.nextRunAt;
      const idempotencyKey = `${s.id}:${scheduledSlot}`;
      const runRecord = {
        id: crypto.randomUUID(),
        scheduleId: s.id,
        userId: s.userId,
        idempotencyKey,
        scheduledFor: scheduledSlot,
        startedAt: new Date(nowMs).toISOString(),
        finishedAt: null,
        status: 'running',
        missedBeforeRun: missedNow,
        taskId: null,
        error: null,
      };
      const inserted = await store.createScheduleRun(runRecord);
      if (!inserted) {
        // Duplicate delivery for this slot; advance nextRunAt safely without re-executing.
        const nextMs = computeNextRunAt(s, nowMs);
        s.nextRunAt = nextMs ? new Date(nextMs).toISOString() : null;
        if (s.kind === 'once') s.status = 'completed';
        await store.saveSchedule(s);
        continue;
      }

      try {
        const task = await executeTask({ schedule: s, idempotencyKey });
        runRecord.taskId = task?.id || null;
        runRecord.status = task?.canonicalStatus || task?.status || 'completed';
        runRecord.finishedAt = new Date(now()).toISOString();
        s.lastRunAt = runRecord.finishedAt;
        if (runRecord.status === 'failed' && s.safeRetry && s.retryCount < s.maxRetries) {
          s.retryCount += 1;
          const backoffMs = Math.min(30 * 60_000, 60_000 * 2 ** (s.retryCount - 1));
          s.nextRunAt = new Date(nowMs + backoffMs).toISOString();
        } else {
          s.retryCount = 0;
          if (s.kind === 'once') {
            s.status = 'completed';
            s.nextRunAt = null;
          } else {
            const nextMs = computeNextRunAt(s, nowMs);
            s.nextRunAt = nextMs ? new Date(nextMs).toISOString() : null;
          }
        }
      } catch (error) {
        runRecord.status = 'failed';
        runRecord.error = String(error?.message || 'Schedule execution failed').slice(0, 300);
        runRecord.finishedAt = new Date(now()).toISOString();
        if (s.safeRetry && s.retryCount < s.maxRetries) {
          s.retryCount += 1;
          const backoffMs = Math.min(30 * 60_000, 60_000 * 2 ** (s.retryCount - 1));
          s.nextRunAt = new Date(nowMs + backoffMs).toISOString();
        } else {
          const nextMs = s.kind === 'once' ? null : computeNextRunAt(s, nowMs);
          s.nextRunAt = nextMs ? new Date(nextMs).toISOString() : null;
          if (s.kind === 'once') s.status = 'failed';
        }
      }
      runRecord.receipt = {
        runId: runRecord.id,
        scheduleId: runRecord.scheduleId,
        idempotencyKey: runRecord.idempotencyKey,
        status: runRecord.status,
        startedAt: runRecord.startedAt,
        completedAt: runRecord.finishedAt,
        evidenceRef: runRecord.taskId ? `task:${runRecord.taskId}` : `schedule_run:${runRecord.id}`,
      };
      await store.saveScheduleRun?.(runRecord);
      await store.saveSchedule(s);
      results.push({ schedule: s, run: runRecord });
    }
    return results;
  }

  return {
    createSchedule,
    pauseSchedule: (userId, scheduleId) => setStatus(userId, scheduleId, 'paused'),
    resumeSchedule: (userId, scheduleId) => setStatus(userId, scheduleId, 'active'),
    cancelSchedule: (userId, scheduleId) => setStatus(userId, scheduleId, 'cancelled'),
    tick,
  };
}

module.exports = {
  preview, approve, cancel, undo, get, list, parse, providers,
  createScheduler, computeNextRunAt, computeNextDailyRunMs, validateTimeZone,
};
