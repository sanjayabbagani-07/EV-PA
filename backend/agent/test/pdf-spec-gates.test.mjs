import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { AgentEngine } from '../engine.mjs';
import { InMemoryStore } from '../store.mjs';
import { ToolRegistry } from '../registry.mjs';
import { AgentError } from '../errors.mjs';
import { createProviderChain } from '../providers.mjs';
import { summarizeMemoriesWithProvenance } from '../memory.mjs';
import { McpClient } from '../mcp-client.mjs';
import { redactNotificationText, sanitizeNotificationInput } from '../notifications.mjs';
import { computeApprovalDigest, verifyApprovalBinding } from '../policy.mjs';
import { youtubeWorkflowTool } from '../tools/youtube.mjs';
import { makeClock, makeEngine, runTask, counterTool } from './helpers.mjs';

const require = createRequire(import.meta.url);
const automation = require('../../automation.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..', '..', '..');

function readRepo(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

// ---------- Stage 1: Agent core, receipts, unverified side effects ----------
test('Stage 1: side-effecting tool without verification is recorded as unverified with evidenceRef', async () => {
  const ctx = makeEngine({
    script: [
      { calls: [{ name: 'toggle_lamp', args: { target: 'desk' } }] },
      { text: 'I asked the lamp to turn on, but could not verify its state.' },
    ],
    tools: [
      counterTool('toggle_lamp', {
        permission: 'auto',
        sideEffects: true,
        run: async () => ({ ok: true, verified: false, data: { requested: 'on' }, verification: 'Command dispatched; state not observed.' }),
      }),
    ],
  });
  const task = await runTask(ctx, 'turn on the lamp');
  assert.equal(task.receipts.length, 1);
  assert.equal(task.receipts[0].status, 'unverified');
  assert.equal(task.receipts[0].observedOutcome, 'unverified');
  assert.equal(task.executions[0].verified, false);
  assert.ok('evidenceRef' in task.receipts[0]);
});

// ---------- Stage 3: Provider fallback rules ----------
test('Stage 3: provider chain falls back when retryable and canFallback=true, but blocks fallback when canFallback=false', async () => {
  let primaryCalls = 0;
  let fallbackCalls = 0;
  const adapters = {
    gemini: async () => {
      primaryCalls += 1;
      throw new AgentError('MODEL_UNAVAILABLE', 'Primary down', { status: 503, retryable: true });
    },
    openai: async () => {
      fallbackCalls += 1;
      return { text: 'Fallback answered', functionCalls: [] };
    },
  };
  const chain = createProviderChain({
    env: { GEMINI_API_KEY: 'g-key', OPENAI_API_KEY: 'o-key' },
    adapters,
  });

  const okRes = await chain({ contents: [], tools: [] }, { canFallback: true });
  assert.equal(okRes.provider, 'openai');
  assert.equal(okRes.fallbackUsed, true);
  assert.equal(primaryCalls, 1);
  assert.equal(fallbackCalls, 1);

  await assert.rejects(
    () => chain({ contents: [], tools: [] }, { canFallback: false }),
    (err) => err instanceof AgentError && err.code === 'MODEL_UNAVAILABLE',
  );
  assert.equal(primaryCalls, 2);
  assert.equal(fallbackCalls, 1, 'Fallback provider must NOT be called when canFallback=false after side effects');
});

test('Stage 3: engine disables provider fallback once a side-effecting tool starts', async () => {
  const seenFallbackFlags = [];
  const store = new InMemoryStore();
  const registry = new ToolRegistry();
  registry.register(counterTool('send_ping', {
    permission: 'auto',
    sideEffects: true,
    parameters: { type: 'object', properties: {} },
    run: async () => ({ ok: true, verified: true, data: { pinged: true } }),
  }));
  let step = 0;
  const engine = new AgentEngine({
    store,
    registry,
    env: { GEMINI_API_KEY: 'test-key' },
    now: makeClock().now,
    sleep: async () => {},
    config: { modelRetries: 0 },
    generate: async (_req, opts) => {
      seenFallbackFlags.push(opts?.canFallback);
      step += 1;
      if (step === 1) {
        return {
          content: { role: 'model', parts: [{ functionCall: { name: 'send_ping', args: {} } }] },
          text: '',
          functionCalls: [{ name: 'send_ping', args: {} }],
          finishReason: 'STOP',
          malformed: false,
        };
      }
      return {
        content: { role: 'model', parts: [{ text: 'Done.' }] },
        text: 'Done.',
        functionCalls: [],
        finishReason: 'STOP',
        malformed: false,
      };
    },
  });
  const task = await engine.startTask({ userId: 'u1', text: 'ping now' });
  await engine.run(task.id);
  assert.deepEqual(seenFallbackFlags, [true, false]);
});

// ---------- Stage 4: Memory provenance, expiry, sensitive filtering ----------
test('Stage 4: summarizeMemoriesWithProvenance returns provenance metadata and excludes expired and sensitive entries', () => {
  const now = Date.parse('2026-12-27T10:00:00Z');
  const memories = [
    {
      id: 'mem-1',
      text: 'Owner prefers concise Telugu and English replies',
      type: 'preference',
      category: 'user_preference',
      source: 'user',
      confidence: 0.95,
      importance: 9,
      createdAt: '2026-12-26T10:00:00Z',
    },
    {
      id: 'mem-2',
      text: 'Temporary meeting prep note',
      type: 'context',
      category: 'temporary_task',
      source: 'task',
      confidence: 0.8,
      importance: 5,
      expiresAt: '2026-12-20T00:00:00Z', // expired
      createdAt: '2026-12-18T10:00:00Z',
    },
    {
      id: 'mem-3',
      text: 'My api key is sk-1234567890abcdefghijklmnop',
      type: 'fact',
      category: 'confirmed_fact',
      source: 'user',
      confidence: 0.9,
      importance: 5,
      createdAt: '2026-12-26T11:00:00Z',
    },
    {
      id: 'mem-4',
      text: 'Owner likes Telugu tech videos on YouTube',
      type: 'preference',
      category: 'user_preference',
      source: 'owner_correction',
      confidence: 0.9,
      importance: 8,
      createdAt: '2026-12-27T01:00:00Z',
    },
  ];

  const out = summarizeMemoriesWithProvenance(memories, { query: 'Telugu replies', now, limit: 5 });
  assert.deepEqual(out.memoryIds, ['mem-1', 'mem-4']);
  assert.deepEqual(out.sources.sort(), ['owner_correction', 'user']);
  assert.equal(out.excludedExpired, 1);
  assert.equal(out.excludedSensitive, 1);
  assert.ok(out.avgConfidence >= 0.9 && out.avgConfidence <= 1);
  assert.match(out.summary, /\[user_preference\|user\]/);
  assert.doesNotMatch(out.summary, /sk-123456/);
  assert.doesNotMatch(out.summary, /Temporary meeting prep/);
});

// ---------- Stage 5: Voice/TTS reliability regressions ----------
test('Stage 5: Android voice/TTS stack skips uninstalled voices, uses USAGE_MEDIA, warns on mute, and avoids cutting itself off', () => {
  const voiceClarity = readRepo('android/app/src/main/java/com/evassistant/mobile/VoiceClarity.java');
  const elevenPlayer = readRepo('android/app/src/main/java/com/evassistant/mobile/ElevenLabsPlayer.java');
  const mainActivity = readRepo('android/app/src/main/java/com/evassistant/mobile/MainActivity.java');
  const wakeService = readRepo('android/app/src/main/java/com/evassistant/mobile/WakeWordService.java');
  const scriptJs = readRepo('frontend/script.js');

  assert.match(voiceClarity, /KEY_FEATURE_NOT_INSTALLED/);
  assert.match(voiceClarity, /isVoiceNotInstalled\(v\)/);

  assert.doesNotMatch(elevenPlayer, /USAGE_ASSISTANT/);
  assert.match(elevenPlayer, /USAGE_MEDIA/);

  assert.doesNotMatch(mainActivity, /USAGE_ASSISTANT/);
  assert.match(mainActivity, /com\.google\.android\.tts/);
  assert.match(mainActivity, /STREAM_MUSIC/);
  assert.match(mainActivity, /tts_muted/);
  assert.match(mainActivity, /Locale\.US/);

  assert.doesNotMatch(wakeService, /USAGE_ASSISTANT/);
  assert.match(wakeService, /com\.google\.android\.tts/);
  assert.match(wakeService, /STREAM_MUSIC/);
  assert.match(wakeService, /tts_muted/);
  assert.match(wakeService, /Locale\.US/);
  assert.match(wakeService, /<\s*650L/);

  assert.match(scriptJs, /savedAutoRead\s*===\s*null/);
  assert.match(scriptJs, /Boolean\(window\.EVNative\?\.speakText\)/);
  assert.doesNotMatch(scriptJs, /scheduleVoiceListening\(750\)/);
  assert.match(scriptJs, /stateObj\.state === "tts_muted"/);
  assert.match(scriptJs, /,\s*1200\);/);
});

// ---------- Stage 6: MCP output size cap ----------
test('Stage 6: McpClient rejects oversized RPC outputs with MCP_OUTPUT_TOO_LARGE', async () => {
  const oversized = JSON.stringify({
    jsonrpc: '2.0',
    id: '1',
    result: { content: 'x'.repeat(5000) },
  });
  const client = new McpClient({
    serverId: 'docs',
    endpoint: 'https://mcp.example.com/rpc',
    maxOutputBytes: 1024,
    fetchImpl: async () => ({
      ok: true,
      headers: { get: () => String(oversized.length) },
      text: async () => oversized,
    }),
  });

  await assert.rejects(
    () => client.rpc('tools/call', { name: 'read_doc', arguments: {} }),
    (err) => err.code === 'MCP_OUTPUT_TOO_LARGE',
  );

  const [toolDef] = client.toRegistryDefinitions([
    { name: 'read_doc', description: 'Read a doc', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  ]);
  const res = await toolDef.run({}, { signal: new AbortController().signal });
  assert.equal(res.ok, false);
  assert.equal(res.verified, false);
  assert.equal(res.error.code, 'MCP_OUTPUT_TOO_LARGE');
});

// ---------- Stage 7: Automation scheduler receipts & idempotency ----------
test('Stage 7: scheduler records structured receipt per run and skips duplicate slot delivery', async () => {
  const schedules = new Map();
  const runs = new Map();
  const store = {
    async createSchedule(s) { schedules.set(s.id, { ...s }); return schedules.get(s.id); },
    async getSchedule(id, userId) { const s = schedules.get(id); return s && s.userId === userId ? s : null; },
    async listSchedules(userId) { return [...schedules.values()].filter((s) => !userId || s.userId === userId); },
    async saveSchedule(s) { schedules.set(s.id, { ...s }); return s; },
    async createScheduleRun(r) {
      if (runs.has(r.idempotencyKey)) return false;
      runs.set(r.idempotencyKey, { ...r });
      return true;
    },
    async saveScheduleRun(r) { runs.set(r.idempotencyKey, { ...r }); return r; },
  };

  let currentTime = Date.parse('2026-12-27T08:00:00Z');
  let executions = 0;
  const scheduler = automation.createScheduler({
    store,
    now: () => currentTime,
    executeTask: async () => {
      executions += 1;
      return { id: 'task-sched-1', canonicalStatus: 'completed' };
    },
  });

  const s = await scheduler.createSchedule({
    userId: 'u1',
    title: 'Morning brief',
    prompt: 'Check agenda',
    kind: 'daily',
    timeZone: 'Asia/Kolkata',
    timeOfDay: '14:00', // 08:30Z
  });

  currentTime = Date.parse('2026-12-27T08:31:00Z');
  const first = await scheduler.tick({ userId: 'u1' });
  assert.equal(executions, 1);
  assert.equal(first.length, 1);
  const receipt = first[0].run.receipt;
  assert.ok(receipt);
  assert.equal(receipt.scheduleId, s.id);
  assert.equal(receipt.runId, first[0].run.id);
  assert.equal(receipt.status, 'completed');
  assert.equal(receipt.evidenceRef, 'task:task-sched-1');
  assert.ok(receipt.idempotencyKey.startsWith(`${s.id}:`));

  // Simulate re-trigger of exact same slot -> must be ignored without re-execution.
  s.nextRunAt = first[0].run.scheduledFor;
  await store.saveSchedule(s);
  const dup = await scheduler.tick({ userId: 'u1' });
  assert.equal(dup.length, 0);
  assert.equal(executions, 1);
});

// ---------- Stage 8: Notification redaction & YouTube honesty ----------
test('Stage 8: notification sanitizer redacts passwords, API keys, bearer tokens, OTPs, and payments', () => {
  const clean = sanitizeNotificationInput({
    app: 'com.example.mail',
    title: 'Security Alert: password is MySecret!99',
    body: 'OTP is 482910. Rs. 12,500 debited from a/c 9988. Bearer eyJhbGciOiJIUzI1NiJ9.abc api_key=sk_live_987654',
  });
  assert.ok(clean);
  assert.equal(clean.untrusted, true);
  assert.doesNotMatch(clean.title, /MySecret!99/);
  assert.doesNotMatch(clean.body, /482910/);
  assert.doesNotMatch(clean.body, /12,500/);
  assert.doesNotMatch(clean.body, /eyJhbGciOiJIUzI1NiJ9/);
  assert.doesNotMatch(clean.body, /sk_live_987654/);
  assert.match(redactNotificationText('passcode: 778899'), /\[redacted-secret\]/);
});

test('Stage 8: YouTube workflow search never claims playback started', async () => {
  const nowMs = Date.parse('2026-12-27T10:00:00Z');
  const pending = new Map();
  const ctx = {
    userId: 'u1',
    now: () => nowMs,
    signal: new AbortController().signal,
    store: {
      listDevices: async () => [{
        id: '11111111-1111-1111-1111-111111111111',
        platform: 'android',
        status: 'active',
        accessibilityEnabled: true,
        lastSeenAt: new Date(nowMs).toISOString(),
      }],
      hasConnectedDevice: () => true,
      createDeviceCommand: async (cmd) => {
        pending.set(cmd.id, cmd);
        return cmd;
      },
      waitForDeviceCommand: async (id) => {
        const cmd = pending.get(id);
        if (cmd?.action === 'open_app') {
          return { ok: true, verified: true, verificationStatus: 'VERIFIED', data: { packageName: 'com.google.android.youtube' } };
        }
        if (cmd?.action === 'get_visible_state') {
          return {
            ok: true,
            verified: true,
            data: {
              snapshotId: 'snap-yt-1',
              packageName: 'com.google.android.youtube',
              visibleLabels: ['Search', 'Telugu songs 2026', 'Top Hits'],
            },
          };
        }
        return { ok: true, verified: true, verificationStatus: 'VERIFIED', data: { snapshotId: 'snap-yt-2' } };
      },
      cancelDeviceCommand: async () => {},
      deleteDeviceCommand: async () => {},
    },
  };
  const res = await youtubeWorkflowTool.run({ step: 'search', query: 'Telugu songs' }, ctx);
  assert.equal(res.ok, true);
  assert.equal(res.data.playbackStarted, false);
  assert.equal(res.data.stage, 'results_observed');
});

// ---------- Stage 9: Canonical SHA-256 approval binding ----------
test('Stage 9: approval digest rejects altered args, wrong owner, wrong task, and expiry', async () => {
  const expiresAt = Date.parse('2026-12-27T12:00:00Z');
  const now = Date.parse('2026-12-27T10:00:00Z');
  const base = {
    ownerId: 'owner-1',
    taskId: 'task-1',
    callId: 'call-1',
    tool: 'android.tap_element',
    args: { target: 'Send', match_by: 'text' },
    target: 'Send',
    expiresAt,
  };
  const digest = await computeApprovalDigest(base);
  const approval = {
    userId: base.ownerId,
    taskId: base.taskId,
    callId: base.callId,
    tool: base.tool,
    expiresAt,
    digest,
  };

  assert.equal((await verifyApprovalBinding(approval, { ...base, now })).ok, true);
  assert.equal((await verifyApprovalBinding(approval, { ...base, args: { target: 'Delete', match_by: 'text' }, now })).code, 'APPROVAL_DIGEST_MISMATCH');
  assert.equal((await verifyApprovalBinding(approval, { ...base, ownerId: 'owner-2', now })).code, 'APPROVAL_OWNER_MISMATCH');
  assert.equal((await verifyApprovalBinding(approval, { ...base, taskId: 'task-2', now })).code, 'APPROVAL_TASK_MISMATCH');
  assert.equal((await verifyApprovalBinding(approval, { ...base, now: expiresAt + 1 })).code, 'APPROVAL_EXPIRED');
});
