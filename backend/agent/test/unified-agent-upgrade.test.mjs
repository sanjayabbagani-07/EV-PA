import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentRuntime } from '../index.mjs';
import { UNIFIED_TASK_STATES, normalizeTaskState } from '../engine.mjs';
import { MEMORY_CATEGORIES, normalizeMemoryMeta } from '../memory.mjs';
import { makeClock, counterTool, echoTool } from './helpers.mjs';

const SECRET = 'ev-unified-upgrade-secret-'.padEnd(48, 'x');
const PASS = 'correct horse battery';

test('unified task-state model maps all lifecycle phases into the 9 required states', () => {
  assert.deepEqual([...UNIFIED_TASK_STATES], [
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
  assert.equal(normalizeTaskState('queued', 'queued'), 'pending');
  assert.equal(normalizeTaskState('running', 'planning'), 'running');
  assert.equal(normalizeTaskState('awaiting_approval', 'awaiting_approval'), 'waiting_for_approval');
  assert.equal(normalizeTaskState('completed', 'succeeded'), 'succeeded');
  assert.equal(normalizeTaskState('completed', 'partial'), 'partially_succeeded');
  assert.equal(normalizeTaskState('failed', 'failed'), 'failed');
  assert.equal(normalizeTaskState('completed', 'blocked'), 'blocked');
  assert.equal(normalizeTaskState('cancelled', 'cancelled'), 'cancelled');
  assert.equal(normalizeTaskState('unverified', 'unverified'), 'unverified');
});

test('voice attribution blocks background speakers from privileged actions while allowing read-only context and keeping owner approvals mandatory', async () => {
  const clock = makeClock(Date.parse('2026-12-22T12:00:00Z'));
  const sideTool = counterTool('privileged_action', { permission: 'confirm', sideEffects: true });
  const readTool = echoTool();
  let turn = 0;
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => {
      turn += 1;
      if (turn === 1) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'privileged_action', args: { target: 'bank' } } }] },
          functionCalls: [{ name: 'privileged_action', args: { target: 'bank' } }],
        };
      }
      return { content: { role: 'model', parts: [{ text: 'Background speech was restricted.' }] }, text: 'Background speech was restricted.', functionCalls: [] };
    },
    logger: { error() {}, warn() {} },
  });
  rt.registry.register(sideTool);
  rt.registry.register(readTool);

  // 1. Background speaker cannot execute privileged/side-effecting tools
  const bgTask = await rt.engine.startTask({
    userId: 'owner',
    text: 'send money now',
    context: { voice: true, voiceAttribution: { speaker: 'background_speaker', confidence: 0.31, enrolled: true, sensitivity: 'balanced' } },
  });
  await rt.engine.run(bgTask.id, 'owner');
  assert.equal(sideTool.runs, 0);
  assert.equal(bgTask.receipts[0].errorCode, 'BACKGROUND_SPEAKER_RESTRICTED');
  assert.equal(bgTask.taskState, 'blocked');

  // 2. Owner voice still requires explicit approval for sensitive tools (voice is NEVER standalone auth)
  turn = 0;
  const ownerTask = await rt.engine.startTask({
    userId: 'owner',
    text: 'send money now',
    context: { voice: true, voiceAttribution: { speaker: 'owner', confidence: 0.94, enrolled: true, sensitivity: 'balanced' } },
  });
  await rt.engine.run(ownerTask.id, 'owner');
  assert.equal(sideTool.runs, 0);
  assert.equal(ownerTask.status, 'awaiting_approval');
  assert.equal(ownerTask.taskState, 'waiting_for_approval');
});

test('connected existing skills are reachable through single ToolRegistry with honest availability and live fetch injection', async () => {
  const clock = makeClock(Date.parse('2026-12-22T12:00:00Z'));
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    fetchImpl: async () => ({
      ok: true,
      text: async () => `<rss><channel><item><title>New EV Model</title><link>https://example.com/release</link><pubDate>${new Date(clock.now() - 3600_000).toUTCString()}</pubDate></item></channel></rss>`,
    }),
    generate: async () => ({ text: 'ok', functionCalls: [] }),
    logger: { error() {}, warn() {} },
  });

  for (const name of [
    'skill.day_organizer',
    'skill.stay_in_touch',
    'skill.unavailable_reply_drafts',
    'skill.whatsapp_audio_transcription',
    'skill.daily_ai_launch_updates',
    'skill.youtube_channel_analytics',
    'skill.everyday_utility',
  ]) {
    assert.ok(rt.registry.has(name), `expected ${name} to be registered`);
  }

  // WhatsApp transcription stays honestly unavailable without WhatsApp connector
  const waBlocked = await rt.registry.execute('skill.whatsapp_audio_transcription', {}, { userId: 'owner', connectors: {} });
  assert.equal(waBlocked.ok, false);
  assert.equal(waBlocked.error.code, 'TOOL_UNAVAILABLE');

  // AI launch updates runs via ctx.fetch and tags untrusted output
  const launches = await rt.registry.execute('skill.daily_ai_launch_updates', { hoursBack: 24, limit: 5 }, {
    userId: 'owner',
    now: clock.now,
    fetch: async () => ({
      ok: true,
      text: async () => `<rss><channel><item><title>AI Update</title><link>https://openai.com/news/test</link><pubDate>${new Date(clock.now() - 1800_000).toUTCString()}</pubDate></item></channel></rss>`,
    }),
  });
  assert.equal(launches.ok, true);
  assert.equal(launches.verified, true);
  assert.equal(launches.data.untrusted, true);
  assert.equal(launches.data.items.length, 1);

  // Everyday local utility runs deterministically without faking external effects
  const dice = await rt.registry.execute('skill.everyday_utility', { kind: 'dice' }, { userId: 'owner' });
  assert.equal(dice.ok, true);
  assert.equal(dice.verified, true);
  assert.match(dice.data.message, /Dice result:/);
});

test('epistemic memory distinguishes categories, auto-expires uncertain inferences/observations, records owner corrections, and injects recent task context', async () => {
  const clock = makeClock(Date.parse('2026-12-22T12:00:00Z'));
  assert.ok(MEMORY_CATEGORIES.has('confirmed_fact'));
  assert.ok(MEMORY_CATEGORIES.has('user_preference'));
  assert.ok(MEMORY_CATEGORIES.has('temporary_task'));
  assert.ok(MEMORY_CATEGORIES.has('model_inference'));
  assert.ok(MEMORY_CATEGORIES.has('unverified_observation'));

  // Uncertain model inference never becomes permanent or high-confidence
  const inf = normalizeMemoryMeta({ category: 'model_inference', confidence: 0.99, userApproved: true }, clock.now());
  assert.equal(inf.category, 'model_inference');
  assert.equal(inf.userApproved, false);
  assert.ok(inf.confidence <= 0.65);
  assert.ok(inf.expiresAt, 'model_inference must automatically expire');

  // Unverified observation auto-expires within 1 day
  const obs = normalizeMemoryMeta({ category: 'unverified_observation', confidence: 0.95 }, clock.now());
  assert.equal(obs.category, 'unverified_observation');
  assert.equal(obs.userApproved, false);
  assert.ok(obs.confidence <= 0.5);
  assert.ok(obs.expiresAt);

  const seenPrompts = [];
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async (req) => {
      seenPrompts.push(req.systemInstruction);
      return { text: 'Understood.', functionCalls: [] };
    },
    logger: { error() {}, warn() {} },
  });

  const saved = await rt.store.addMemory('owner', 'Prefers morning briefings at 7am', { type: 'preference', category: 'user_preference' });
  await rt.store.updateMemory('owner', saved.id, { text: 'Prefers morning briefings at 7:30am' });
  const list = await rt.store.listMemories('owner');
  assert.equal(list[0].source, 'owner_correction');
  assert.ok(list[0].correctedAt);

  const first = await rt.engine.startTask({ userId: 'owner', text: 'Check weather in Hyderabad' });
  await rt.engine.run(first.id, 'owner');
  const second = await rt.engine.startTask({ userId: 'owner', text: 'What about tomorrow?' });
  await rt.engine.run(second.id, 'owner');

  assert.match(seenPrompts[1], /Recent task context/);
  assert.match(seenPrompts[1], /Check weather in Hyderabad/);
  assert.match(seenPrompts[1], /\[user_preference\]/);
});

test('integration: multi-step Android voice request propagates operationId & taskId, recovers from stale snapshot, and records verified receipts', async () => {
  const clock = makeClock(Date.parse('2026-12-22T12:00:00Z'));
  const deviceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  let step = 0;
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => {
      step += 1;
      if (step === 1) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'ev_android_get_visible_state', args: {} } }] },
          functionCalls: [{ name: 'ev_android_get_visible_state', args: {} }],
        };
      }
      if (step === 2) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'ev_android_tap_element', args: { target: 'el_0', match_by: 'ref_id', expected_snapshot_id: 'snap-1' } } }] },
          functionCalls: [{ name: 'ev_android_tap_element', args: { target: 'el_0', match_by: 'ref_id', expected_snapshot_id: 'snap-1' } }],
        };
      }
      return { content: { role: 'model', parts: [{ text: 'Opened the selected item.' }] }, text: 'Opened the selected item.', functionCalls: [] };
    },
    logger: { error() {}, warn() {} },
  });

  await rt.store.createDevice({
    id: deviceId,
    userId: 'owner',
    platform: 'android',
    name: 'Motorola Edge',
    status: 'active',
    tokenHash: '1'.repeat(64),
    createdAt: new Date(clock.now()).toISOString(),
    lastSeenAt: new Date(clock.now()).toISOString(),
    accessibilityEnabled: true,
    appDiscoveryAvailable: true,
  });

  const task = await rt.engine.startTask({
    userId: 'owner',
    text: 'Tap the first item on screen',
    context: { voice: true, voiceAttribution: { speaker: 'owner', confidence: 0.91, enrolled: true, sensitivity: 'balanced' } },
  });
  const runP = rt.engine.run(task.id, 'owner');

  const claimNext = async () => {
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 0));
      const cmd = await rt.store.claimNextDeviceCommand(deviceId, clock.now());
      if (cmd) return cmd;
    }
    return null;
  };

  const cmd1 = await claimNext();
  assert.equal(cmd1.action, 'get_visible_state');
  assert.equal(cmd1.taskId, task.id);
  assert.ok(cmd1.operationId);
  await rt.store.completeDeviceCommand(deviceId, cmd1.id, {
    ok: true,
    verified: true,
    verification: 'Read fresh visible state.',
    data: { snapshotId: 'snap-1', packageName: 'com.android.settings', visibleLabels: ['Wi-Fi'] },
  }, clock.now());

  const cmd2 = await claimNext();
  assert.equal(cmd2.action, 'tap_element');
  assert.equal(cmd2.taskId, task.id);
  assert.ok(cmd2.operationId && cmd2.operationId !== cmd1.operationId);
  await rt.store.completeDeviceCommand(deviceId, cmd2.id, {
    ok: true,
    verified: true,
    verification: 'Tap accepted and UI transition observed.',
    data: { target: 'el_0', screenChanged: true, postObservation: { snapshotId: 'snap-2', packageName: 'com.android.settings' } },
  }, clock.now());

  await runP;
  const view = await rt.engine.view(task);
  assert.equal(view.taskState, 'succeeded');
  assert.equal(view.receipts.length, 2);
  assert.equal(view.receipts[1].status, 'verified');
  assert.equal(view.receipts[1].observedOutcome, 'verified');
});

test('regression DEF-26/28: fast-routed side-effect blocked by background_speaker preserves policy summary and taskState=blocked', async () => {
  const clock = makeClock(Date.parse('2026-12-23T00:00:00Z'));
  const deviceId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  let llmCalls = 0;
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => { llmCalls += 1; return { text: 'LLM', functionCalls: [] }; },
    logger: { error() {}, warn() {} },
  });
  await rt.store.createDevice({
    id: deviceId,
    userId: 'owner',
    platform: 'android',
    name: 'Motorola Edge',
    status: 'active',
    tokenHash: '2'.repeat(64),
    createdAt: new Date(clock.now()).toISOString(),
    lastSeenAt: new Date(clock.now()).toISOString(),
    accessibilityEnabled: true,
    appDiscoveryAvailable: true,
  });

  const task = await rt.engine.startTask({
    userId: 'owner',
    text: 'search youtube for news',
    context: { voice: true, voiceAttribution: { speaker: 'background_speaker', confidence: 0.25, enrolled: true, sensitivity: 'balanced' } },
  });
  await rt.engine.run(task.id, 'owner');
  assert.equal(llmCalls, 0);
  assert.equal(task.taskState, 'blocked');
  assert.equal(task.receipts[0].errorCode, 'BACKGROUND_SPEAKER_RESTRICTED');
  assert.match(task.result.text, /Background speech cannot execute privileged/i);
  assert.equal(await rt.store.claimNextDeviceCommand(deviceId, clock.now()), null);
});
