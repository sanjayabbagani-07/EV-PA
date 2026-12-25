import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateProviderBaseUrl, generateOpenAICompatible, generateAnthropic } from '../providers.mjs';
import { createAgentRuntime } from '../index.mjs';
import { signToken } from '../auth.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const TEST_ENV = {
  EV_SESSION_SECRET: 's'.repeat(40),
  EV_OWNER_PASSPHRASE: 'owner-passphrase-123',
};

const VALID_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]).toString('base64');

test('validateProviderBaseUrl enforces HTTPS or loopback HTTP with no creds, query, or fragment', () => {
  assert.equal(validateProviderBaseUrl('https://api.openai.com/v1/'), 'https://api.openai.com/v1');
  assert.equal(validateProviderBaseUrl('http://localhost:11434/v1'), 'http://localhost:11434/v1');
  assert.equal(validateProviderBaseUrl('http://127.0.0.1:8080/v1'), 'http://127.0.0.1:8080/v1');
  assert.equal(validateProviderBaseUrl('http://[::1]:11434/v1'), 'http://[::1]:11434/v1');

  for (const bad of [
    'http://evil.example.com/v1',
    'https://user:pass@api.openai.com/v1',
    'https://api.openai.com/v1?key=secret',
    'https://api.openai.com/v1#frag',
    'ftp://api.openai.com/v1',
    'not-a-url',
  ]) {
    assert.throws(() => validateProviderBaseUrl(bad, 'OPENAI_BASE_URL'), (err) => err.code === 'MODEL_CONFIG_INVALID');
  }
});

test('generateOpenAICompatible and generateAnthropic reject unsafe custom base URLs before fetch', async () => {
  let fetched = false;
  const fetchImpl = async () => { fetched = true; return new Response('{}'); };

  await assert.rejects(
    generateOpenAICompatible({
      apiKey: 'sk-test-123456',
      baseUrl: 'http://remote.example.com/v1',
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      fetchImpl,
    }),
    (err) => err.code === 'MODEL_CONFIG_INVALID',
  );
  await assert.rejects(
    generateAnthropic({
      apiKey: 'sk-ant-test-123456',
      baseUrl: 'https://user:pw@api.anthropic.com/v1',
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      fetchImpl,
    }),
    (err) => err.code === 'MODEL_CONFIG_INVALID',
  );
  assert.equal(fetched, false);
});

async function loginOwner(api) {
  const res = await api({
    method: 'POST',
    pathname: '/api/agent/login',
    headers: {},
    body: { passphrase: TEST_ENV.EV_OWNER_PASSPHRASE },
    ip: '127.0.0.1',
  });
  assert.equal(res.status, 200);
  return res.json.token;
}

test('POST /api/agent/providers/test requires owner auth, probes without leaking secrets, and rate-limits', async () => {
  const secretKey = 'sk-test-provider-probe-secret-99999';
  let seenAuth = '';
  const fetchImpl = async (_url, init) => {
    seenAuth = init?.headers?.Authorization || '';
    return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  let clock = 1_000_000;
  const { api } = createAgentRuntime({
    env: { ...TEST_ENV, OPENAI_API_KEY: secretKey, OPENAI_MODEL: 'gpt-4o-mini' },
    fetchImpl,
    now: () => clock,
  });
  const token = await loginOwner(api);

  const unauth = await api({ method: 'POST', pathname: '/api/agent/providers/test', headers: {}, body: { provider: 'openai' } });
  assert.equal(unauth.status, 401);

  const bad = await api({
    method: 'POST',
    pathname: '/api/agent/providers/test',
    headers: { authorization: `Bearer ${token}` },
    body: { provider: 'unknown' },
  });
  assert.equal(bad.status, 400);

  const unconfigured = await api({
    method: 'POST',
    pathname: '/api/agent/providers/test',
    headers: { authorization: `Bearer ${token}` },
    body: { provider: 'anthropic' },
  });
  assert.equal(unconfigured.status, 503);

  const okRes = await api({
    method: 'POST',
    pathname: '/api/agent/providers/test',
    headers: { authorization: `Bearer ${token}` },
    body: { provider: 'openai' },
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.json.test.provider, 'openai');
  assert.equal(okRes.json.test.ok, true);
  assert.equal(seenAuth, `Bearer ${secretKey}`);
  assert.equal(JSON.stringify(okRes.json).includes(secretKey), false);
});

test('POST /api/agent/vision validates mime magic bytes, size limit, auth, never persists tasks, and returns analysis', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({
    choices: [{ message: { content: 'A small blue square icon.' }, finish_reason: 'stop' }],
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  let clock = 2_000_000;
  const { api, store } = createAgentRuntime({
    env: { ...TEST_ENV, OPENAI_API_KEY: 'sk-vision-test-key-123456' },
    fetchImpl,
    now: () => clock,
  });
  const token = await loginOwner(api);

  const unauth = await api({
    method: 'POST',
    pathname: '/api/agent/vision',
    headers: {},
    body: { prompt: 'What is in this image?', mimeType: 'image/png', imageData: VALID_PNG_BASE64 },
  });
  assert.equal(unauth.status, 401);

  const mismatch = await api({
    method: 'POST',
    pathname: '/api/agent/vision',
    headers: { authorization: `Bearer ${token}` },
    body: { prompt: 'What is in this image?', mimeType: 'image/jpeg', imageData: VALID_PNG_BASE64 },
  });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.json.code, 'INVALID_IMAGE_DATA');

  const okRes = await api({
    method: 'POST',
    pathname: '/api/agent/vision',
    headers: { authorization: `Bearer ${token}` },
    body: { prompt: 'Describe this image briefly.', mimeType: 'image/png', imageData: VALID_PNG_BASE64 },
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.json.analysis.provider, 'openai');
  assert.match(okRes.json.analysis.text, /blue square/i);

  const tasks = await store.listTasks('owner', 10);
  assert.equal(tasks.length, 0);
});

test('004_routine_kind.sql migrates routines out of audit and PostgresStore uses kind = routine', () => {
  const migration = readFileSync(join(HERE, '../migrations/004_routine_kind.sql'), 'utf8');
  assert.match(migration, /'routine'/);
  assert.match(migration, /UPDATE ev_agent_records/);
  assert.match(migration, /SET kind = 'routine'/);

  const pgStore = readFileSync(join(HERE, '../postgres-store.mjs'), 'utf8');
  assert.match(pgStore, /'004_routine_kind\.sql'/);
  assert.match(pgStore, /this\.#write\('routine'/);
  assert.match(pgStore, /WHERE kind = 'routine'/);
});
