import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEngine, runTask, counterTool, echoTool } from './helpers.mjs';
import { createAgentRuntime } from '../index.mjs';
import { computeApprovalDigest } from '../policy.mjs';

const SECRET = 'm1-session-secret-'.padEnd(48, 'x');
const PASS = 'correct horse battery';

test('milestone-1: receipts, canonicalStatus, stepPlan, and checkpoint are persisted per step', async () => {
  const act = counterTool();
  const ctx = makeEngine({
    script: [
      { calls: [{ name: 'echo', args: { text: 'hello' } }, { name: 'do_action', args: { target: 'alice' } }] },
      { text: 'All done.' },
    ],
    tools: [echoTool(), act],
  });
  const task = await ctx.engine.startTask({ userId: 'owner', text: 'echo and act' });
  await ctx.engine.run(task.id);
  assert.equal(task.status, 'awaiting_approval');
  assert.equal(task.canonicalStatus, 'awaiting_approval');
  assert.equal(task.receipts.length, 1);
  assert.equal(task.receipts[0].status, 'observed');
  assert.equal(task.receipts[0].toolId, 'echo');
  assert.ok(task.receipts[0].operationId);
  assert.equal(task.checkpoint.phase, 'awaiting_approval');

  const { resume } = await ctx.engine.resolveApproval({ approvalId: task.pendingApprovalId, userId: 'owner', decision: 'approve' });
  await resume();
  const view = await ctx.engine.view(task);
  assert.equal(view.status, 'completed');
  assert.equal(view.canonicalStatus, 'succeeded');
  assert.equal(view.receipts.length, 2);
  assert.equal(view.receipts[1].status, 'verified');
  assert.equal(view.stepPlan.length, 2);
});

test('milestone-1: idempotencyKey deduplicates task creation over HTTP and engine', async () => {
  const calls = [];
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    generate: async () => { calls.push(1); return { text: 'Once.', functionCalls: [] }; },
    logger: { error() {}, warn() {} },
  });
  const login = await rt.api({ method: 'POST', pathname: '/api/agent/login', body: { passphrase: PASS }, ip: '1.1.1.1' });
  const token = login.json.token;

  const first = await rt.api({
    method: 'POST', pathname: '/api/agent/tasks',
    headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'idem-key-123' },
    body: { text: 'say once', wait: true }, ip: '1.1.1.1',
  });
  assert.equal(first.status, 200);
  const second = await rt.api({
    method: 'POST', pathname: '/api/agent/tasks',
    headers: { authorization: `Bearer ${token}` },
    body: { text: 'say once', idempotencyKey: 'idem-key-123', wait: true }, ip: '1.1.1.1',
  });
  assert.equal(second.status, 200);
  assert.equal(second.json.deduplicated, true);
  assert.equal(second.json.task.id, first.json.task.id);
  assert.equal(calls.length, 1);

  const receiptsRes = await rt.api({
    method: 'GET', pathname: `/api/agent/tasks/${first.json.task.id}/receipts`,
    headers: { authorization: `Bearer ${token}` }, ip: '1.1.1.1',
  });
  assert.equal(receiptsRes.status, 200);
  assert.equal(receiptsRes.json.canonicalStatus, 'succeeded');
});

test('milestone-1: approval binding rejects mutated arguments even with valid approvalId', async () => {
  const act = counterTool();
  const ctx = makeEngine({
    script: [{ calls: [{ name: 'do_action', args: { target: 'alice' } }] }, { text: 'Blocked.' }],
    tools: [act],
  });
  const task = await runTask(ctx);
  assert.equal(task.status, 'awaiting_approval');
  const approval = await ctx.store.getApproval(task.pendingApprovalId, 'owner');
  assert.ok(approval.digest);
  const expectedDigest = await computeApprovalDigest({
    ownerId: 'owner', taskId: task.id, callId: task.executions.length === 0 ? task._internal.queue[0].callId : '',
    tool: 'do_action', args: { target: 'alice' }, target: 'alice', expiresAt: approval.expiresAt,
  });
  assert.equal(approval.digest, expectedDigest);

  // Tamper queued arguments after approval request was created
  task._internal.queue[0].args = { target: 'mallory' };
  const { resume } = await ctx.engine.resolveApproval({ approvalId: approval.id, userId: 'owner', decision: 'approve' });
  await resume();
  assert.equal(act.runs, 0, 'mutated arguments must never dispatch');
  assert.equal(task.executions[0].status, 'rejected');
  assert.equal(task.executions[0].error.code, 'APPROVAL_DIGEST_MISMATCH');
});

test('milestone-1: cancellation stops remaining queued effects and records cancelled receipts', async () => {
  const act1 = counterTool('act_one', { permission: 'auto' });
  const act2 = counterTool('act_two', { permission: 'confirm' });
  const ctx = makeEngine({
    script: [{ calls: [{ name: 'act_one', args: { target: 'a' } }, { name: 'act_two', args: { target: 'b' } }] }],
    tools: [act1, act2],
  });
  const task = await runTask(ctx);
  assert.equal(task.status, 'awaiting_approval');
  assert.equal(act1.runs, 1);
  assert.equal(act2.runs, 0);
  await ctx.engine.cancel(task.id, 'owner');
  assert.equal(task.status, 'cancelled');
  assert.equal(act2.runs, 0);
  assert.equal(task.receipts.at(-1).errorCode, 'CANCELLED');
});

test('milestone-1: restart recovery marks in-flight side-effect tasks as unverified, never auto-replayed', async () => {
  const ctx = makeEngine({ script: [] });
  const task = await ctx.engine.startTask({ userId: 'owner', text: 'send message' });
  task.status = 'running';
  task.canonicalStatus = 'running';
  task._internal.inFlightOp = {
    operationId: `${task.id}:0:0`,
    stepId: 'step-0',
    tool: 'android.tap_element',
    sideEffects: true,
    startedAt: new Date(ctx.clock.now()).toISOString(),
  };
  await ctx.store.saveTask(task);

  const recovered = await ctx.store.recoverInterruptedTasks(ctx.clock.now() + 5000);
  assert.equal(recovered.length, 1);
  const reloaded = await ctx.store.getTask(task.id, 'owner');
  assert.equal(reloaded.status, 'unverified');
  assert.equal(reloaded.canonicalStatus, 'unverified');
  assert.equal(reloaded.error.code, 'UNCERTAIN_SIDE_EFFECT_ON_RESTART');
  assert.equal(reloaded.receipts[0].status, 'unverified');
  assert.equal(reloaded.receipts[0].nextAction, 'observe_before_retry');
  assert.equal(reloaded._internal, null);
});
