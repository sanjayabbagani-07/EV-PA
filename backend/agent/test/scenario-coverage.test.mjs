// Comprehensive verification of the 13 required EV-PA mission scenarios.
// Uses real AgentEngine, InMemoryStore, ToolRegistry, providers, fast-router, and HTTP API.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgentRuntime, InMemoryStore } from '../index.mjs';
import { clearFastRouterState, matchFastCommand } from '../fast-router.mjs';
import { generate as geminiGenerate } from '../gemini.mjs';
import { generateAnthropic, generateOpenAICompatible } from '../providers.mjs';
import { AgentError } from '../errors.mjs';
import { jsonResponse, makeClock } from './helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const androidJavaDir = path.join(repoRoot, 'android/app/src/main/java/com/evassistant/mobile');
const SECRET = 'ev-scenario-coverage-secret-'.padEnd(48, 's');
const PASS = 'scenario test passphrase 99';

async function pairActiveDevice(rt, clock, { id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', accessibilityEnabled = true } = {}) {
  await rt.store.createDevice({
    id,
    userId: 'owner',
    platform: 'android',
    name: 'Test Android Device',
    status: 'active',
    tokenHash: 'a'.repeat(64),
    createdAt: new Date(clock.now()).toISOString(),
    lastSeenAt: new Date(clock.now()).toISOString(),
    accessibilityEnabled,
    appDiscoveryAvailable: true,
    screenCaptureEnabled: false,
  });
  return id;
}

async function claimNext(store, deviceId, nowMs) {
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 0));
    const cmd = await store.claimNextDeviceCommand(deviceId, nowMs);
    if (cmd) return cmd;
  }
  return null;
}

test('Scenario 1: User asks EV to open an app (English & Telugu) and EV verifies foreground truthfully', async () => {
  clearFastRouterState();
  const clock = makeClock();
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => { throw new Error('Should not invoke LLM for deterministic app open'); },
    logger: { error() {}, warn() {} },
  });
  const deviceId = await pairActiveDevice(rt, clock);

  const t1 = await rt.engine.startTask({ userId: 'owner', text: 'open YouTube' });
  const p1 = rt.engine.run(t1.id);
  const c1 = await claimNext(rt.store, deviceId, clock.now());
  assert.equal(c1.action, 'open_app');
  assert.equal(c1.arguments.app_name, 'YouTube');
  await rt.store.completeDeviceCommand(deviceId, c1.id, {
    ok: true,
    verified: true,
    verification: 'Launched YouTube and verified it reached the foreground.',
    data: { app: 'YouTube', packageName: 'com.google.android.youtube', launchInitiated: true, observedForeground: true, snapshotId: 'snap-yt-1' },
  }, clock.now());
  await p1;
  assert.equal(t1.canonicalStatus, 'succeeded');
  assert.equal(t1.taskState, 'succeeded');
  assert.equal(t1.receipts[0].status, 'verified');

  // Telugu request
  const t2 = await rt.engine.startTask({ userId: 'owner', text: 'Calculator ఓపెన్ చేయి' });
  const p2 = rt.engine.run(t2.id);
  const c2 = await claimNext(rt.store, deviceId, clock.now());
  assert.equal(c2.action, 'open_app');
  await rt.store.completeDeviceCommand(deviceId, c2.id, {
    ok: true,
    verified: true,
    verification: 'Launched Calculator and verified it reached the foreground.',
    data: { app: 'Calculator', packageName: 'com.google.android.calculator', launchInitiated: true, observedForeground: true },
  }, clock.now());
  await p2;
  assert.equal(t2.canonicalStatus, 'succeeded');
});

test('Scenario 2: User interrupts EV while speaking (barge-in, echo grace, stopAppTts overlap guard)', () => {
  const wake = fs.readFileSync(path.join(androidJavaDir, 'WakeWordService.java'), 'utf8');
  const main = fs.readFileSync(path.join(androidJavaDir, 'MainActivity.java'), 'utf8');
  const script = fs.readFileSync(path.join(repoRoot, 'frontend/script.js'), 'utf8');

  assert.match(wake, /isWithinEchoGraceWindow\(\)/, 'must guard initial TTS self-echo before barge-in');
  assert.match(wake, /if \(speaking && !isWithinEchoGraceWindow\(\)\) cancelSpeech\(\);/);
  assert.match(wake, /ttsStartedAtMs = SystemClock\.elapsedRealtime\(\);/);
  assert.match(main, /stopAppTts\(\);try\{startService\(new Intent\(MainActivity\.this,WakeWordService\.class\)\.setAction\(WakeWordService\.ACTION_SPEAK_TEXT\)/);
  assert.match(script, /window\.EVNative\?\.cancelSpeech\?\.\(\)/);
});

test('Scenario 3: Wake-word recognition fails (silent backoff avoided, wake_error & recognizer_unavailable surfaced)', () => {
  const wake = fs.readFileSync(path.join(androidJavaDir, 'WakeWordService.java'), 'utf8');
  const script = fs.readFileSync(path.join(repoRoot, 'frontend/script.js'), 'utf8');

  assert.match(wake, /ERROR_NO_MATCH \|\| error == SpeechRecognizer\.ERROR_SPEECH_TIMEOUT/);
  assert.match(wake, /emitVoiceState\("wake_error"\)/);
  assert.match(wake, /if \(recognizer == null\) \{\s*emitVoiceState\("recognizer_unavailable"\);/);
  assert.match(script, /stateObj\.state === "wake_error"/);
  assert.match(script, /stateObj\.state === "recognizer_unavailable"/);
});

test('Scenario 4: Microphone permission is revoked (permission_revoked preserved across onDestroy)', () => {
  const wake = fs.readFileSync(path.join(androidJavaDir, 'WakeWordService.java'), 'utf8');
  const script = fs.readFileSync(path.join(repoRoot, 'frontend/script.js'), 'utf8');

  assert.match(wake, /permissionRevoked = true;\s*emitVoiceState\("permission_revoked"\);/);
  assert.match(wake, /if \(!permissionRevoked\) emitVoiceState\("stopped"\);/);
  assert.match(script, /Microphone permission was revoked/);
});

test('Scenario 5: Accessibility permission is disabled (android UI actions return blocked/ACCESSIBILITY_REQUIRED)', async () => {
  const clock = makeClock();
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => ({ text: 'unused', functionCalls: [] }),
    logger: { error() {}, warn() {} },
  });
  await pairActiveDevice(rt, clock, { accessibilityEnabled: false });

  const task = await rt.engine.startTask({ userId: 'owner', text: 'scroll down' });
  await rt.engine.run(task.id);
  assert.equal(task.fastRoute, 'fast_scroll');
  assert.equal(task.canonicalStatus, 'blocked');
  assert.equal(task.taskState, 'blocked');
  assert.equal(task.receipts[0].errorCode, 'ACCESSIBILITY_REQUIRED');
  assert.equal(task.receipts[0].status, 'blocked');
});

test('Scenario 6: Internet connection disappears during a task (device offline / command network error fails truthfully)', async () => {
  const clock = makeClock();
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => { throw new AgentError('MODEL_NETWORK', 'Could not reach AI service.', { retryable: true, status: 502 }); },
    sleep: async () => {},
    logger: { error() {}, warn() {} },
  });
  const task = await rt.engine.startTask({ userId: 'owner', text: 'Explain quantum physics' });
  await rt.engine.run(task.id);
  assert.equal(task.status, 'failed');
  assert.equal(task.canonicalStatus, 'failed');
  assert.equal(task.error.code, 'MODEL_NETWORK');
});

test('Scenario 7: AI provider returns an error or malformed tool call across Gemini, OpenAI-compat, and Anthropic', async () => {
  // Gemini non-object args -> malformed: true
  const gResp = await geminiGenerate({
    apiKey: 'AIzaTestFakeKey00000000000000000',
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
    fetchImpl: async () => jsonResponse({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ functionCall: { name: 'android.open_app', args: 'not-an-object' } }] } }],
    }),
  });
  assert.equal(gResp.malformed, true);

  // OpenAI empty tool name / array args -> malformed: true
  const oResp = await generateOpenAICompatible({
    apiKey: 'sk-test-fake-00000000000000',
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
    fetchImpl: async () => jsonResponse({
      choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ id: '1', function: { name: '', arguments: '[1,2]' } }] } }],
    }),
  });
  assert.equal(oResp.malformed, true);

  // Anthropic empty HTTP 200 -> retryable MODEL_EMPTY
  await assert.rejects(
    () => generateAnthropic({
      apiKey: 'sk-ant-fake-00000000000000',
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      fetchImpl: async () => jsonResponse({}),
    }),
    (err) => err instanceof AgentError && err.code === 'MODEL_EMPTY' && err.retryable === true,
  );

  // Anthropic malformed tool_use input -> malformed: true
  const aResp = await generateAnthropic({
    apiKey: 'sk-ant-fake-00000000000000',
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
    fetchImpl: async () => jsonResponse({
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', id: 'tu_1', name: 'android.open_app', input: 'bad' }],
    }),
  });
  assert.equal(aResp.malformed, true);

  // Engine retries malformed calls and fails cleanly after repeated malformed responses
  const clock = makeClock();
  let calls = 0;
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => { calls += 1; return { malformed: true, functionCalls: [], text: '' }; },
    logger: { error() {}, warn() {} },
  });
  const task = await rt.engine.startTask({ userId: 'owner', text: 'do something' });
  await rt.engine.run(task.id);
  assert.equal(calls, 3);
  assert.equal(task.error.code, 'MODEL_MALFORMED_CALL');
  assert.equal(task.canonicalStatus, 'failed');
});

test('Scenario 8: Tool fails halfway through execution (STALE_SNAPSHOT releases fingerprint so re-observe + retry succeeds)', async () => {
  const clock = makeClock();
  let step = 0;
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => {
      step += 1;
      if (step === 1) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'ev_android_tap_element', args: { target: 'Videos', match_by: 'text' } } }] },
          functionCalls: [{ name: 'ev_android_tap_element', args: { target: 'Videos', match_by: 'text' } }],
        };
      }
      if (step === 2) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'ev_android_get_visible_state', args: {} } }] },
          functionCalls: [{ name: 'ev_android_get_visible_state', args: {} }],
        };
      }
      if (step === 3) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'ev_android_tap_element', args: { target: 'Videos', match_by: 'text' } } }] },
          functionCalls: [{ name: 'ev_android_tap_element', args: { target: 'Videos', match_by: 'text' } }],
        };
      }
      return { content: { role: 'model', parts: [{ text: 'Recovered and tapped Videos.' }] }, text: 'Recovered and tapped Videos.', functionCalls: [] };
    },
    logger: { error() {}, warn() {} },
  });
  const deviceId = await pairActiveDevice(rt, clock);

  const task = await rt.engine.startTask({ userId: 'owner', text: 'Tap Videos tab after checking screen' });
  const runP = rt.engine.run(task.id);

  // 1st tap fails pre-dispatch with STALE_SNAPSHOT
  const c1 = await claimNext(rt.store, deviceId, clock.now());
  assert.equal(c1.action, 'tap_element');
  await rt.store.completeDeviceCommand(deviceId, c1.id, {
    ok: false, verified: false, error: { code: 'STALE_SNAPSHOT', message: 'Screen changed; re-read state.', retryable: true },
  }, clock.now());

  // Re-observe
  const c2 = await claimNext(rt.store, deviceId, clock.now());
  assert.equal(c2.action, 'get_visible_state');
  await rt.store.completeDeviceCommand(deviceId, c2.id, {
    ok: true, verified: true, verification: 'Observed refreshed screen.', data: { snapshotId: 'snap-2', packageName: 'com.google.android.youtube' },
  }, clock.now());

  // Retry tap succeeds (NOT wrongly blocked by DUPLICATE_ACTION_BLOCKED!)
  const c3 = await claimNext(rt.store, deviceId, clock.now());
  assert.equal(c3.action, 'tap_element');
  await rt.store.completeDeviceCommand(deviceId, c3.id, {
    ok: true, verified: true, verification: 'Tapped Videos and verified screen changed.', data: { postObservation: { snapshotId: 'snap-3' } },
  }, clock.now());

  await runP;
  assert.equal(task.status, 'completed');
  assert.equal(task.receipts[0].errorCode, 'STALE_SNAPSHOT');
  assert.equal(task.receipts[1].status, 'verified');
  assert.equal(task.receipts[2].status, 'verified');
  assert.equal(task.canonicalStatus, 'partial'); // honest: 1 failed step + verified steps
});

test('Scenario 9: Task is cancelled cleanly with cancelled receipts and expired pending approvals', async () => {
  const clock = makeClock();
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => ({
      content: { role: 'model', parts: [{ functionCall: { name: 'save_memory', args: { text: 'My test preference' } } }] },
      functionCalls: [{ name: 'save_memory', args: { text: 'My test preference' } }],
    }),
    logger: { error() {}, warn() {} },
  });
  const task = await rt.engine.startTask({ userId: 'owner', text: 'Remember my test preference' });
  await rt.engine.run(task.id);
  assert.equal(task.status, 'awaiting_approval');
  const approvalId = task.pendingApprovalId;

  await rt.engine.cancel(task.id, 'owner');
  assert.equal(task.status, 'cancelled');
  assert.equal(task.canonicalStatus, 'cancelled');
  assert.equal(task.taskState, 'cancelled');
  assert.equal(task.receipts[0].errorCode, 'CANCELLED');
  const approval = await rt.store.getApproval(approvalId, 'owner');
  assert.equal(approval.status, 'cancelled');
});

test('Scenario 10: Backend restarts during a task (side-effect in flight becomes unverified, pending approvals expire)', async () => {
  const clock = makeClock();
  const store = new InMemoryStore({ now: clock.now });
  const taskId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const approvalId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  await store.createTask({
    id: taskId,
    userId: 'owner',
    status: 'running',
    canonicalStatus: 'running',
    taskState: 'running',
    text: 'Tap send',
    createdAt: new Date(clock.now()).toISOString(),
    updatedAt: new Date(clock.now()).toISOString(),
    progress: { phase: 'running_tool' },
    receipts: [],
    _internal: { inFlightOp: { operationId: 'op-1', stepId: 'step-1', tool: 'android.tap_element', sideEffects: true, startedAt: new Date(clock.now()).toISOString() } },
  });
  await store.createApproval({
    id: approvalId, taskId, userId: 'owner', status: 'pending',
    createdAt: new Date(clock.now()).toISOString(), expiresAt: clock.now() + 60_000,
  });

  const recovered = await store.recoverInterruptedTasks(clock.now() + 5000);
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].status, 'unverified');
  assert.equal(recovered[0].error.code, 'UNCERTAIN_SIDE_EFFECT_ON_RESTART');
  assert.equal(recovered[0].receipts[0].status, 'unverified');
  assert.equal((await store.getApproval(approvalId, 'owner')).status, 'expired');
});

test('Scenario 11: Persistent memory is unavailable (tasks continue with memoryStatus.degraded; API returns 503 MEMORY_UNAVAILABLE)', async () => {
  const clock = makeClock();
  const store = new InMemoryStore({ now: clock.now });
  store.listMemories = async () => { throw new Error('DB memory table offline'); };

  const rt = createAgentRuntime({
    store,
    env: { GEMINI_API_KEY: 'test', OPENROUTER_API_KEY: 'sk-or-test-key', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => ({ content: { role: 'model', parts: [{ text: 'Answered without memory.' }] }, text: 'Answered without memory.', functionCalls: [] }),
    logger: { error() {}, warn() {} },
  });

  const token = (await rt.api({ method: 'POST', pathname: '/api/agent/login', body: { passphrase: PASS }, ip: '127.0.0.1' })).json.token;

  // Status API accurately reports OpenRouter configured even without Gemini
  const statusOnlyOR = createAgentRuntime({
    store,
    env: { OPENROUTER_API_KEY: 'sk-or-only', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    logger: { error() {}, warn() {} },
  });
  const orToken = (await statusOnlyOR.api({ method: 'POST', pathname: '/api/agent/login', body: { passphrase: PASS }, ip: '127.0.0.1' })).json.token;
  const stRes = await statusOnlyOR.api({ method: 'GET', pathname: '/api/agent/status', headers: { authorization: `Bearer ${orToken}` }, ip: '127.0.0.1' });
  assert.equal(stRes.json.model.configured, true);

  // Memory endpoint returns honest 503 MEMORY_UNAVAILABLE
  const memRes = await rt.api({ method: 'GET', pathname: '/api/agent/memory', headers: { authorization: `Bearer ${token}` }, ip: '127.0.0.1' });
  assert.equal(memRes.status, 503);
  assert.equal(memRes.json.code, 'MEMORY_UNAVAILABLE');

  // Task still succeeds gracefully with degraded memory flag & event
  const task = await rt.engine.startTask({ userId: 'owner', text: 'Say hello' });
  await rt.engine.run(task.id);
  assert.equal(task.status, 'completed');
  assert.equal(task.memoryStatus.degraded, true);
  assert.equal(task.memoryStatus.available, false);
  assert.ok(task.events.some((e) => e.kind === 'memory'));
});

test('Scenario 12: Sensitive action requires explicit single-use owner approval', async () => {
  const clock = makeClock();
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => ({
      content: { role: 'model', parts: [{ functionCall: { name: 'save_memory', args: { text: 'Prefers Telugu voice' } } }] },
      functionCalls: [{ name: 'save_memory', args: { text: 'Prefers Telugu voice' } }],
    }),
    logger: { error() {}, warn() {} },
  });
  const task = await rt.engine.startTask({ userId: 'owner', text: 'Remember I prefer Telugu voice' });
  await rt.engine.run(task.id);
  assert.equal(task.status, 'awaiting_approval');
  assert.equal(task.taskState, 'waiting_for_approval');
  const approvalId = task.pendingApprovalId;
  assert.ok(approvalId);
  assert.equal((await rt.store.listMemories('owner')).length, 0, 'memory must NOT be saved before approval');

  // Reject prevents execution
  const { resume } = await rt.engine.resolveApproval({ approvalId, userId: 'owner', decision: 'reject' });
  assert.equal((await rt.store.listMemories('owner')).length, 0);
  // Second claim on same approval fails
  await assert.rejects(
    () => rt.engine.resolveApproval({ approvalId, userId: 'owner', decision: 'approve' }),
    (err) => err instanceof AgentError && err.code === 'APPROVAL_ALREADY_RESOLVED',
  );
  assert.equal(typeof resume, 'function');
});

test('Scenario 13: EV cannot verify whether an action succeeded (reports unverified, never succeeded, and fast-router fallbacks never lie)', async () => {
  clearFastRouterState();
  const clock = makeClock();
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => { throw new Error('Should not invoke LLM'); },
    logger: { error() {}, warn() {} },
  });
  const deviceId = await pairActiveDevice(rt, clock);

  const task = await rt.engine.startTask({ userId: 'owner', text: 'open Notes' });
  const runP = rt.engine.run(task.id);
  const cmd = await claimNext(rt.store, deviceId, clock.now());
  await rt.store.completeDeviceCommand(deviceId, cmd.id, {
    ok: true,
    verified: false,
    verification: 'Android accepted the launch intent; foreground readiness was not verified.',
    data: { app: 'Notes', launchInitiated: true, observedForeground: false },
  }, clock.now());
  await runP;

  assert.equal(task.canonicalStatus, 'unverified');
  assert.equal(task.taskState, 'unverified');
  assert.equal(task.receipts[0].status, 'unverified');
  assert.match(task.result.text, /could not be verified/i);

  // Fast-router formatResult with empty receipts never claims success
  const tctx = { userId: 'owner', store: rt.store, now: clock.now };
  for (const phrase of ['go back', 'go home', 'scroll down', 'swipe left', 'pause music', 'volume up', 'open wifi settings']) {
    const match = matchFastCommand(phrase, { registry: rt.registry, toolContext: tctx });
    assert.ok(match, `expected fast-router match for "${phrase}"`);
    const fallback = match.formatResult([], []);
    assert.match(fallback, /could not be verified/i, `fallback for "${phrase}" must not claim success without receipt`);
  }
});
