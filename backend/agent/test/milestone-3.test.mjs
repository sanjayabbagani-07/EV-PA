import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentError } from '../errors.mjs';
import { createProviderChain, generateOpenAICompatible, generateAnthropic, describeConfiguredProviders } from '../providers.mjs';
import { createAgentRuntime } from '../index.mjs';
import { jsonResponse, makeClock } from './helpers.mjs';

test('milestone-3: OpenAI-compatible and Anthropic adapters normalize tool calls and protect API keys', async () => {
  let seenOpenAI;
  const openaiRes = await generateOpenAICompatible({
    apiKey: 'sk-test-openai-secret-123456',
    model: 'gpt-4o-mini',
    systemInstruction: 'Be brief.',
    contents: [{ role: 'user', parts: [{ text: 'check time' }] }],
    tools: [{ name: 'get_time', description: 'Get time', parameters: { type: 'object', properties: {} } }],
    fetchImpl: async (url, init) => {
      seenOpenAI = { url, init };
      return jsonResponse({
        choices: [{
          finish_reason: 'tool_calls',
          message: { content: null, tool_calls: [{ id: 'tc_1', type: 'function', function: { name: 'get_time', arguments: '{}' } }] },
        }],
      });
    },
  });
  assert.equal(seenOpenAI.init.headers.Authorization, 'Bearer sk-test-openai-secret-123456');
  assert.equal(openaiRes.functionCalls[0].name, 'get_time');
  assert.equal(openaiRes.provider, 'openai-compatible');

  let seenAnth;
  const anthRes = await generateAnthropic({
    apiKey: 'sk-ant-test-secret-123456',
    model: 'claude-3-5-haiku-latest',
    systemInstruction: 'Be brief.',
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
    fetchImpl: async (url, init) => {
      seenAnth = { url, init };
      return jsonResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hello Boss.' }] });
    },
  });
  assert.equal(seenAnth.init.headers['x-api-key'], 'sk-ant-test-secret-123456');
  assert.equal(anthRes.text, 'Hello Boss.');
  assert.equal(anthRes.provider, 'anthropic');

  const desc = describeConfiguredProviders({ GEMINI_API_KEY: 'AIzaTest12345678901234567890', OPENAI_API_KEY: 'sk-test1234567890123456' });
  assert.equal(desc.find((p) => p.id === 'gemini').configured, true);
  assert.equal(desc.find((p) => p.id === 'openai').configured, true);
  assert.ok(!JSON.stringify(desc).includes('AIzaTest'));
  assert.ok(!JSON.stringify(desc).includes('sk-test'));
});

test('milestone-3: provider fallback works before side effects and is forbidden after side effects', async () => {
  const chain = createProviderChain({
    env: { GEMINI_API_KEY: 'AIzaTest123', OPENAI_API_KEY: 'sk-test123' },
    adapters: {
      gemini: async () => { throw new AgentError('MODEL_UNAVAILABLE', 'Gemini down', { retryable: true }); },
      openai: async () => ({ content: { role: 'model', parts: [{ text: 'Fallback answered.' }] }, text: 'Fallback answered.', functionCalls: [], finishReason: 'stop', malformed: false }),
    },
  });
  const ok = await chain({ contents: [], tools: [] }, { canFallback: true });
  assert.equal(ok.text, 'Fallback answered.');
  assert.equal(ok.fallbackUsed, true);
  assert.equal(ok.provider, 'openai');

  await assert.rejects(chain({ contents: [], tools: [] }, { canFallback: false }), { code: 'MODEL_UNAVAILABLE' });
});

test('milestone-3: fast deterministic router bypasses LLM while enforcing policy and receipts', async () => {
  let llmCalls = 0;
  const clock = makeClock();
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'AIzaTest12345678901234567890', EV_SESSION_SECRET: 'k'.repeat(48), EV_OWNER_PASSPHRASE: 'correct horse battery' },
    now: clock.now,
    generate: async () => { llmCalls += 1; return { text: 'LLM used', functionCalls: [] }; },
    logger: { error() {}, warn() {} },
  });

  // Fast-route get_time with context.fastRoute: true
  const t1 = await rt.engine.startTask({ userId: 'owner', text: 'what time is it?', context: { timeZone: 'Asia/Kolkata', fastRoute: true } });
  await rt.engine.run(t1.id);
  assert.equal(llmCalls, 0);
  assert.equal(t1.status, 'completed');
  assert.equal(t1.fastRoute, 'fast_get_time');
  assert.equal(t1.receipts[0].toolId, 'get_time');
  assert.equal(t1.receipts[0].status, 'observed');

  // Fast-route Android open_app when connected
  const deviceId = '33333333-3333-4333-8333-333333333333';
  await rt.store.createDevice({
    id: deviceId, userId: 'owner', platform: 'android', name: 'Moto', status: 'active',
    tokenHash: 'c'.repeat(64), createdAt: new Date(clock.now()).toISOString(), lastSeenAt: new Date(clock.now()).toISOString(),
    accessibilityEnabled: true, appDiscoveryAvailable: true,
  });
  const t2 = await rt.engine.startTask({ userId: 'owner', text: 'open YouTube' });
  const runP = rt.engine.run(t2.id);
  let cmd = null;
  for (let i = 0; i < 20 && !cmd; i++) {
    await new Promise((r) => setTimeout(r, 0));
    cmd = await rt.store.claimNextDeviceCommand(deviceId, clock.now());
  }
  assert.equal(cmd.action, 'open_app');
  await rt.store.completeDeviceCommand(deviceId, cmd.id, {
    ok: true, verified: true, verification: 'Verified YouTube in foreground.',
    data: { app: 'YouTube', packageName: 'com.google.android.youtube', observedForeground: true },
  }, clock.now());
  await runP;
  assert.equal(llmCalls, 0);
  assert.equal(t2.fastRoute, 'fast_open_app');
  assert.equal(t2.canonicalStatus, 'succeeded');
});
