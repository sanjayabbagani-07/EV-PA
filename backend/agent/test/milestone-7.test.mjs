import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createAgentRuntime } from '../index.mjs';
import { makeClock } from './helpers.mjs';

const require = createRequire(import.meta.url);
const { computeNextDailyRunMs, createScheduler, preview, cancel } = require('../../automation.js');

const SECRET = 'm7-secret-'.padEnd(48, 'x');
const PASS = 'correct horse battery';

test('milestone-7: legacy automation preview/cancel still work and DST daily schedule math is accurate', () => {
  const prev = preview('Send an email to Alice');
  assert.equal(prev.ok, true);
  assert.equal(cancel(prev.workflow.id).workflow.status, 'cancelled');

  // America/New_York springs forward on 2026-03-08 (EST UTC-5 -> EDT UTC-4).
  // 2026-03-08T01:00:00-05:00 is 2026-03-08T06:00:00Z. Next 09:00 local must be 13:00Z (EDT), not 14:00Z.
  const beforeSpring = Date.parse('2026-03-08T06:00:00Z');
  const nextSpring = computeNextDailyRunMs('09:00', 'America/New_York', beforeSpring);
  assert.equal(new Date(nextSpring).toISOString(), '2026-03-08T13:00:00.000Z');

  // Fall back on 2026-11-01 (EDT UTC-4 -> EST UTC-5): 09:00 local must be 14:00Z.
  const beforeFall = Date.parse('2026-11-01T05:00:00Z');
  const nextFall = computeNextDailyRunMs('09:00', 'America/New_York', beforeFall);
  assert.equal(new Date(nextFall).toISOString(), '2026-11-01T14:00:00.000Z');
});

test('milestone-7: durable scheduler prevents duplicate slots, reports missed runs, and supports pause/resume/cancel', async () => {
  const clock = makeClock(Date.parse('2026-12-13T10:00:00Z'));
  let executions = 0;
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => { executions += 1; return { text: 'Checked.', functionCalls: [] }; },
    logger: { error() {}, warn() {} },
  });
  const token = (await rt.api({ method: 'POST', pathname: '/api/agent/login', body: { passphrase: PASS }, ip: '1.1.1.1' })).json.token;

  const created = await rt.api({
    method: 'POST', pathname: '/api/agent/schedules',
    headers: { authorization: `Bearer ${token}` },
    body: { title: 'Check weather', prompt: 'What is the time?', kind: 'interval', intervalMs: 60_000, timeZone: 'Asia/Kolkata' },
    ip: '1.1.1.1',
  });
  assert.equal(created.status, 201);
  const sid = created.json.schedule.id;

  // Advance by 3 minutes (2 missed slots + 1 current due slot) -> executes ONCE, reports missedRunsCount >= 2.
  clock.advance(185_000);
  const tick1 = await rt.api({ method: 'POST', pathname: '/api/agent/schedules/tick', headers: { authorization: `Bearer ${token}` }, ip: '1.1.1.1' });
  assert.equal(tick1.status, 200);
  assert.equal(tick1.json.executedCount, 1);
  assert.equal(executions, 1);
  assert.ok(tick1.json.runs[0].schedule.missedRunsCount >= 2);

  // Calling tick again at the same timestamp must not re-run.
  const tick2 = await rt.api({ method: 'POST', pathname: '/api/agent/schedules/tick', headers: { authorization: `Bearer ${token}` }, ip: '1.1.1.1' });
  assert.equal(tick2.json.executedCount, 0);
  assert.equal(executions, 1);

  // Pause prevents future runs until resumed.
  await rt.api({ method: 'POST', pathname: `/api/agent/schedules/${sid}/pause`, headers: { authorization: `Bearer ${token}` }, ip: '1.1.1.1' });
  clock.advance(120_000);
  const whilePaused = await rt.api({ method: 'POST', pathname: '/api/agent/schedules/tick', headers: { authorization: `Bearer ${token}` }, ip: '1.1.1.1' });
  assert.equal(whilePaused.json.executedCount, 0);

  await rt.api({ method: 'POST', pathname: `/api/agent/schedules/${sid}/resume`, headers: { authorization: `Bearer ${token}` }, ip: '1.1.1.1' });
  await rt.api({ method: 'POST', pathname: `/api/agent/schedules/${sid}/cancel`, headers: { authorization: `Bearer ${token}` }, ip: '1.1.1.1' });
  clock.advance(120_000);
  const afterCancel = await rt.api({ method: 'POST', pathname: '/api/agent/schedules/tick', headers: { authorization: `Bearer ${token}` }, ip: '1.1.1.1' });
  assert.equal(afterCancel.json.executedCount, 0);

  const runs = await rt.api({ method: 'GET', pathname: `/api/agent/schedules/${sid}/runs`, headers: { authorization: `Bearer ${token}` }, ip: '1.1.1.1' });
  assert.equal(runs.json.runs.length, 1);
});

test('milestone-7: duplicate schedule slot idempotency key blocks double side effects & safeRetry schedules backoff', async () => {
  const clock = makeClock(Date.parse('2026-12-13T10:00:00Z'));
  const rt = createAgentRuntime({ env: { GEMINI_API_KEY: 'test' }, now: clock.now });
  let attempts = 0;
  const scheduler = createScheduler({
    store: rt.store,
    now: clock.now,
    executeTask: async () => {
      attempts += 1;
      if (attempts === 1) return { id: 't1', status: 'failed', canonicalStatus: 'failed' };
      return { id: 't2', status: 'completed', canonicalStatus: 'succeeded' };
    },
  });
  const sched = await scheduler.createSchedule({
    userId: 'owner', title: 'Retryable check', prompt: 'check', kind: 'interval', intervalMs: 60_000, safeRetry: true, maxRetries: 2,
  });
  clock.advance(61_000);
  const firstTick = await scheduler.tick({ userId: 'owner' });
  assert.equal(firstTick[0].schedule.retryCount, 1);
  // Duplicate slot write directly must fail idempotency check
  const dup = await rt.store.createScheduleRun({
    id: 'dup-id', scheduleId: sched.id, userId: 'owner', idempotencyKey: firstTick[0].run.idempotencyKey,
    scheduledFor: firstTick[0].run.scheduledFor, startedAt: new Date(clock.now()).toISOString(), status: 'running',
  });
  assert.equal(dup, null);

  // Advance 61s for backoff retry -> succeeds and resets retryCount
  clock.advance(61_000);
  const secondTick = await scheduler.tick({ userId: 'owner' });
  assert.equal(secondTick[0].run.status, 'succeeded');
  assert.equal(secondTick[0].schedule.retryCount, 0);
});
