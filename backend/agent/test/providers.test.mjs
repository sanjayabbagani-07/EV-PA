import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentError } from '../errors.mjs';
import { createModelRouter, generateAnthropic, generateOpenAiCompatible } from '../providers.mjs';
import { jsonResponse } from './helpers.mjs';

const tool = {
  name: 'ev_get_time',
  description: 'Get the current time for the requested timezone.',
  parameters: { type: 'object', properties: { timeZone: { type: 'string' } }, required: ['timeZone'] },
};

test('Anthropic adapter normalizes tool calls and preserves tool result IDs', async () => {
  const requests = [];
  const fetchImpl = async (_url, init) => {
    requests.push({ headers: init.headers, body: JSON.parse(init.body) });
    return jsonResponse({
      content: [{ type: 'tool_use', id: 'toolu_123', name: 'ev_get_time', input: { timeZone: 'UTC' } }],
      stop_reason: 'tool_use',
    });
  };
  const first = await generateAnthropic({
    apiKey: 'anthropic-test-secret', model: 'claude-test', systemInstruction: 'sys',
    contents: [{ role: 'user', parts: [{ text: 'time?' }] }], tools: [tool], fetchImpl,
  });
  assert.deepEqual(first.functionCalls, [{ id: 'toolu_123', name: 'ev_get_time', args: { timeZone: 'UTC' } }]);
  assert.equal(first.content.role, 'model');
  assert.equal(requests[0].headers['x-api-key'], 'anthropic-test-secret');
  assert.equal(requests[0].body.tools[0].input_schema.required[0], 'timeZone');

  await generateAnthropic({
    apiKey: 'anthropic-test-secret', model: 'claude-test', contents: [
      { role: 'model', parts: [{ functionCall: { id: 'toolu_123', name: 'ev_get_time', args: { timeZone: 'UTC' } } }] },
      { role: 'user', parts: [{ functionResponse: { id: 'toolu_123', name: 'ev_get_time', response: { ok: true } } }] },
    ],
    fetchImpl: async (_url, init) => {
      requests.push({ body: JSON.parse(init.body) });
      return jsonResponse({ content: [{ type: 'text', text: 'It is noon.' }] });
    },
  });
  assert.equal(requests[1].body.messages[0].content[0].type, 'tool_use');
  assert.equal(requests[1].body.messages[1].content[0].tool_use_id, 'toolu_123');
});

test('vision adapters send explicit image data without enabling tools', async () => {
  const image = { mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' };
  let anthropicBody;
  await generateAnthropic({
    apiKey: 'secret', model: 'vision-model', contents: [{ role: 'user', parts: [
      { text: 'Describe this picture.' }, { inlineData: image },
    ] }],
    fetchImpl: async (_url, init) => {
      anthropicBody = JSON.parse(init.body);
      return jsonResponse({ content: [{ type: 'text', text: 'A tiny image.' }] });
    },
  });
  assert.deepEqual(anthropicBody.messages[0].content[1], {
    type: 'image', source: { type: 'base64', media_type: image.mimeType, data: image.data },
  });

  let openAiBody;
  await generateOpenAiCompatible({
    apiKey: 'secret', model: 'vision-model', contents: [{ role: 'user', parts: [{ inlineData: image }] }],
    fetchImpl: async (_url, init) => {
      openAiBody = JSON.parse(init.body);
      return jsonResponse({ choices: [{ message: { content: 'A tiny image.' } }] });
    },
  });
  assert.deepEqual(openAiBody.messages[1].content, [{
    type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.data}` },
  }]);
  assert.equal(openAiBody.tools, undefined);
});

test('OpenAI-compatible adapter normalizes a function call and sends the key only in headers', async () => {
  let request;
  const result = await generateOpenAiCompatible({
    apiKey: 'openai-test-secret', baseUrl: 'https://models.example/v1/', model: 'model-1',
    contents: [{ role: 'user', parts: [{ text: 'time?' }] }], tools: [tool],
    fetchImpl: async (url, init) => {
      request = { url: String(url), headers: init.headers, body: JSON.parse(init.body) };
      return jsonResponse({ choices: [{ message: {
        content: null,
        tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'ev_get_time', arguments: '{"timeZone":"UTC"}' } }],
      } }] });
    },
  });
  assert.equal(request.url, 'https://models.example/v1/chat/completions');
  assert.equal(request.headers.Authorization, 'Bearer openai-test-secret');
  assert.equal(request.body.messages[1].content, 'time?');
  assert.equal(request.body.tools[0].function.parameters.required[0], 'timeZone');
  assert.deepEqual(result.functionCalls, [{ id: 'call-1', name: 'ev_get_time', args: { timeZone: 'UTC' } }]);
  assert.ok(!JSON.stringify(request.body).includes('openai-test-secret'));

  await generateOpenAiCompatible({
    apiKey: 'openai-test-secret', baseUrl: 'https://models.example/v1', model: 'model-1',
    contents: [
      { role: 'model', parts: [{ functionCall: { id: 'call-1', name: 'ev_get_time', args: { timeZone: 'UTC' } } }] },
      { role: 'user', parts: [{ functionResponse: { id: 'call-1', name: 'ev_get_time', response: { ok: true } } }] },
    ],
    fetchImpl: async (_url, init) => {
      request = { body: JSON.parse(init.body) };
      return jsonResponse({ choices: [{ message: { content: 'It is noon.' } }] });
    },
  });
  assert.equal(request.body.messages[1].tool_calls[0].id, 'call-1');
  assert.equal(request.body.messages[2].role, 'tool');
  assert.equal(request.body.messages[2].tool_call_id, 'call-1');
});

test('provider failures are safe and malformed OpenAI tool arguments do not execute', async () => {
  await assert.rejects(generateOpenAiCompatible({
    apiKey: 'secret', model: 'x', contents: [],
    fetchImpl: async () => jsonResponse({ error: { message: 'secret internal upstream detail' } }, 401),
  }), (error) => error.code === 'MODEL_KEY_REJECTED' && !JSON.stringify(error).includes('secret'));

  const malformed = await generateOpenAiCompatible({
    apiKey: 'secret', model: 'x', contents: [],
    fetchImpl: async () => jsonResponse({ choices: [{ message: { tool_calls: [
      { id: 'call-1', function: { name: 'ev_get_time', arguments: '{' } },
    ] } }] }),
  });
  assert.equal(malformed.malformed, true);
  assert.deepEqual(malformed.functionCalls, []);
});

test('model router falls back only when allowed and never exposes provider credentials', async () => {
  let calls = 0;
  const router = createModelRouter({
    env: {
      EV_MODEL_PROVIDER: 'gemini', EV_MODEL_FALLBACKS: 'anthropic',
      GEMINI_API_KEY: 'gemini-secret', ANTHROPIC_API_KEY: 'anthropic-secret',
    },
    fetchImpl: async (url) => {
      calls += 1;
      if (String(url).includes('generativelanguage.googleapis.com')) return jsonResponse({}, 503);
      return jsonResponse({ content: [{ type: 'text', text: 'Backup response.' }] });
    },
  });
  const response = await router.generate({ systemInstruction: 'sys', contents: [], tools: [], allowFallback: true });
  assert.equal(response.provider, 'anthropic');
  assert.equal(response.text, 'Backup response.');
  assert.equal(calls, 2);
  assert.ok(!JSON.stringify(router.status).includes('secret'));

  calls = 0;
  await assert.rejects(router.generate({ systemInstruction: 'sys', contents: [], tools: [], allowFallback: false }), {
    code: 'MODEL_UNAVAILABLE',
  });
  assert.equal(calls, 1, 'a disabled fallback makes only the selected provider request');
});

test('router validates provider names and rejects unsafe custom endpoints', () => {
  assert.throws(() => createModelRouter({ env: { EV_MODEL_PROVIDER: 'unknown' } }), { code: 'MODEL_CONFIG_INVALID' });
  assert.throws(() => createModelRouter({ env: { OPENAI_BASE_URL: 'http://example.test/v1' } }), { code: 'MODEL_CONFIG_INVALID' });
  assert.throws(() => createModelRouter({ env: { OPENAI_BASE_URL: 'https://user:pass@example.test/v1' } }), { code: 'MODEL_CONFIG_INVALID' });
  const router = createModelRouter({ env: { OPENAI_BASE_URL: 'http://127.0.0.1:8080/v1', EV_MODEL_PROVIDER: 'openai' } });
  assert.equal(router.status.providers.find((provider) => provider.name === 'openai').configured, true);
  assert.equal(router.status.providers.find((provider) => provider.name === 'openai').capabilities.streaming, false);
});

test('provider router does not mask non-retryable configuration failures', async () => {
  const router = createModelRouter({ env: { EV_MODEL_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'key' }, fetchImpl: async () => jsonResponse({}, 401) });
  await assert.rejects(router.generate({ contents: [], tools: [], allowFallback: true }), (error) => {
    assert.ok(error instanceof AgentError);
    return error.code === 'MODEL_KEY_REJECTED' && error.retryable === false;
  });
});

test('a configured backup cannot silently replace an unconfigured primary', async () => {
  let requests = 0;
  const router = createModelRouter({
    env: { EV_MODEL_PROVIDER: 'gemini', EV_MODEL_FALLBACKS: 'anthropic', ANTHROPIC_API_KEY: 'key' },
    fetchImpl: async () => { requests += 1; return jsonResponse({ content: [{ type: 'text', text: 'unexpected' }] }); },
  });
  await assert.rejects(router.generate({ contents: [], tools: [], allowFallback: true }), {
    code: 'MODEL_NOT_CONFIGURED',
  });
  assert.equal(requests, 0);
});

test('provider checks are opt-in, per-provider, and image analysis never receives tools', async () => {
  const sent = [];
  const router = createModelRouter({
    env: { EV_MODEL_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-secret' },
    fetchImpl: async (_url, init) => {
      sent.push({ headers: init.headers, body: JSON.parse(init.body) });
      return jsonResponse({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] });
    },
  });
  const check = await router.testConnection('gemini');
  assert.deepEqual(check, { provider: 'gemini', model: 'gemini-3.8-flash' });
  const analysis = await router.analyzeImage({
    prompt: 'Describe this image.', mimeType: 'image/jpeg', data: '/9j/4AAQSkZJRgABAQAAAQABAAD/',
  });
  assert.equal(analysis.text, 'OK');
  assert.equal(sent[1].body.contents[0].parts[1].inlineData.mimeType, 'image/jpeg');
  assert.equal(sent[1].body.tools, undefined);
  assert.equal(sent[0].headers['x-goog-api-key'], 'test-secret');
  assert.ok(!JSON.stringify(router.status).includes('test-secret'));
  await assert.rejects(router.testConnection('openai'), { code: 'MODEL_NOT_CONFIGURED' });
});
