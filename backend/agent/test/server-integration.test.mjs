// Boots the REAL backend/server.js as a child process and talks to it over HTTP.
// Proves the /api/agent wiring works and that existing endpoints are untouched. No network access needed.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { PostgresStore } from '../postgres-store.mjs';

const backendDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const BASE = `http://127.0.0.1:${PORT}`;
const PASS = 'integration passphrase 123';
let child;

async function startServer() {
  child = spawn(process.execPath, ['server.js'], {
    cwd: backendDir,
    env: {
      PATH: process.env.PATH,
      PORT: String(PORT),
      EV_SESSION_SECRET: 'z'.repeat(48),
      EV_OWNER_PASSPHRASE: PASS,
      ALLOWED_ORIGIN: 'https://example.test',
      ...(process.env.TEST_DATABASE_URL ? { DATABASE_URL: process.env.TEST_DATABASE_URL } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const starting = child;
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start')), 8000);
    starting.stdout.on('data', (d) => { if (String(d).includes('listening')) { clearTimeout(t); resolve(); } });
    starting.on('exit', (c) => reject(new Error(`server exited early (${c})`)));
  });
}

async function stopServer() {
  const stopping = child;
  child = null;
  if (!stopping || stopping.exitCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 3000);
    stopping.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    stopping.kill();
  });
}

before(startServer);
after(stopServer);

const req = async (method, path, { body, token } = {}) => {
  const res = await fetch(BASE + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, headers: res.headers, json: await res.json().catch(() => null) };
};

test('existing endpoints still work', async () => {
  const health = await req('GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.ok, true);
  assert.deepEqual(health.json.persistence, process.env.TEST_DATABASE_URL
    ? { configured: true, durable: true, type: 'postgresql' }
    : { configured: false, durable: false, type: 'in_memory' });
  assert.equal((await req('GET', '/api/tools')).status, 200);
  assert.equal((await req('GET', '/api/does-not-exist')).status, 404);
});

test('CORS preflight allows authenticated conversation deletion', async () => {
  const res = await fetch(`${BASE}/api/agent/conversations`, {
    method: 'OPTIONS',
    headers: { Origin: 'https://example.test', 'Access-Control-Request-Method': 'DELETE' },
  });
  assert.equal(res.status, 204);
  assert.match(res.headers.get('access-control-allow-headers'), /Authorization/);
  assert.match(res.headers.get('access-control-allow-methods'), /DELETE/);
});

test('conversation routes persist through the real HTTP server', async () => {
  const { json: { token } } = await req('POST', '/api/agent/login', { body: { passphrase: PASS } });
  const conversationId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  assert.equal((await req('POST', '/api/agent/conversations', {
    token, body: { id: conversationId, title: 'HTTP integration' },
  })).status, 201);
  assert.equal((await req('POST', `/api/agent/conversations/${conversationId}/messages`, {
    token, body: { id: messageId, role: 'user', text: 'Persist this test message' },
  })).status, 200);
  const loaded = await req('GET', `/api/agent/conversations/${conversationId}`, { token });
  assert.deepEqual(loaded.json.conversation.messages.map((message) => message.text), ['Persist this test message']);
  assert.equal((await req('DELETE', `/api/agent/conversations/${conversationId}`, { token })).json.deleted, true);
});

test('conversation and personal memory survive a backend process restart', {
  skip: !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL to run PostgreSQL restart persistence tests.',
}, async () => {
  const { json: { token } } = await req('POST', '/api/agent/login', { body: { passphrase: PASS } });
  const conversationId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  const store = new PostgresStore({ connectionString: process.env.TEST_DATABASE_URL });
  let memory;
  try {
    await store.initialize();
    memory = await store.addMemory('owner', 'I prefer concise answers');
  } finally {
    await store.close();
  }
  assert.ok(memory);

  await req('POST', '/api/agent/conversations', {
    token, body: { id: conversationId, title: 'Restart persistence test' },
  });
  await req('POST', `/api/agent/conversations/${conversationId}/messages`, {
    token, body: { id: messageId, role: 'user', text: 'Keep this after restart' },
  });

  await stopServer();
  await startServer();

  const conversation = await req('GET', `/api/agent/conversations/${conversationId}`, { token });
  assert.deepEqual(conversation.json.conversation.messages.map(({ text }) => text), ['Keep this after restart']);
  const memories = await req('GET', '/api/agent/memory', { token });
  assert.ok(memories.json.memories.some(({ id, text }) => id === memory.id && text === 'I prefer concise answers'));

  await req('DELETE', `/api/agent/conversations/${conversationId}`, { token });
  await req('POST', '/api/agent/memory/delete', { token, body: { id: memory.id } });
});

test('agent routes: auth required, bad JSON handled, login works', async () => {
  assert.equal((await req('GET', '/api/agent/status')).status, 401);
  const badJson = await fetch(`${BASE}/api/agent/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{nope' });
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).code, 'INVALID_JSON');
  assert.equal((await req('POST', '/api/agent/login', { body: { passphrase: 'wrong' } })).status, 401);
  const login = await req('POST', '/api/agent/login', { body: { passphrase: PASS } });
  assert.equal(login.status, 200);
  const status = await req('GET', '/api/agent/status', { token: login.json.token });
  assert.equal(status.status, 200);
  assert.equal(status.json.model.configured, false, 'no GEMINI_API_KEY in this test environment');
  assert.ok(status.json.tools.some((t) => t.name === 'get_time' && t.available));
  assert.equal(status.json.tools.find((t) => t.name === 'web_search').available, false);
});

test('Android pairing endpoints are mounted on the existing backend', async () => {
  const { json: { token: ownerToken } } = await req('POST', '/api/agent/login', { body: { passphrase: PASS } });
  const pairing = await req('POST', '/api/agent/devices/pairings', { token: ownerToken, body: {} });
  assert.equal(pairing.status, 200);
  const paired = await req('POST', '/api/agent/device/pair', {
    body: { code: pairing.json.code, name: 'Integration phone', platform: 'android' },
  });
  assert.equal(paired.status, 201);
  const status = await req('GET', '/api/agent/device/status', { token: paired.json.deviceToken });
  assert.equal(status.status, 200);
  assert.equal(status.json.device.name, 'Integration phone');
  const disconnected = await req('POST', '/api/agent/device/disconnect', { token: paired.json.deviceToken, body: {} });
  assert.equal(disconnected.json.disconnected, true);
  assert.equal((await req('GET', '/api/agent/device/status', { token: paired.json.deviceToken })).status, 401);
});

test('agent task runs through the real server and fails honestly when Gemini is not configured', async () => {
  const { json: { token } } = await req('POST', '/api/agent/login', { body: { passphrase: PASS } });
  const r = await req('POST', '/api/agent/tasks', { token, body: { text: 'what time is it?', wait: true } });
  assert.equal(r.status, 200);
  assert.equal(r.json.task.status, 'failed');
  assert.equal(r.json.task.error.code, 'MODEL_NOT_CONFIGURED');

  // Verify SSE stream endpoint returns valid event-stream payload for existing task
  const sseRes = await fetch(`${BASE}/api/agent/tasks/${r.json.task.id}/stream`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(sseRes.status, 200);
  assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
  const sseBody = await sseRes.text();
  assert.match(sseBody, /event: task/);
  assert.match(sseBody, /MODEL_NOT_CONFIGURED/);
});
