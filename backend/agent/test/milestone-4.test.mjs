import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentRuntime } from '../index.mjs';
import { buildMemorySummary, rankMemories } from '../memory.mjs';
import { makeClock } from './helpers.mjs';

const SECRET = 'm4-secret-'.padEnd(48, 'x');
const PASS = 'correct horse battery';

test('milestone-4: memory metadata, ranking, expiry, provenance, and lastUsedAt', async () => {
  const clock = makeClock(Date.parse('2026-12-01T10:00:00Z'));
  const seenPrompts = [];
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async (req) => { seenPrompts.push(req.systemInstruction); return { text: 'Ok.', functionCalls: [] }; },
    logger: { error() {}, warn() {} },
  });
  await rt.store.addMemory('owner', 'I prefer green tea in the morning', { type: 'preference', importance: 8, source: 'user' });
  await rt.store.addMemory('owner', 'My laptop is a ThinkPad', { type: 'fact', importance: 3, source: 'user' });
  await rt.store.addMemory('owner', 'Temporary flight reminder', { type: 'context', ttlDays: 1 });
  await rt.store.addMemory('stranger', 'Stranger private secret fact', { type: 'fact', importance: 10 });

  const ranked = rankMemories(await rt.store.listMemories('owner'), 'what tea do I like?', { now: clock.now() });
  assert.equal(ranked[0].text, 'I prefer green tea in the morning');
  assert.match(ranked[0].whyUsed, /Matched query terms \(tea\)/);

  // Advance clock past 1-day TTL -> expired memory disappears
  clock.advance(2 * 86_400_000);
  const afterExpiry = await rt.store.listMemories('owner');
  assert.equal(afterExpiry.some((m) => m.text.includes('Temporary flight')), false);

  const task = await rt.engine.startTask({ userId: 'owner', text: 'make me tea' });
  await rt.engine.run(task.id);
  assert.ok(task.memoriesUsed.length > 0);
  assert.ok(!seenPrompts[0].includes('Stranger private secret'));
  const updated = await rt.store.listMemories('owner');
  assert.ok(updated.every((m) => typeof m.lastUsedAt === 'string'));

  const summary = buildMemorySummary([
    { role: 'user', text: 'Book green tea and call Mom' },
    { role: 'user', text: 'My PIN is 1234' },
  ], { conversationId: 'conv-1' });
  assert.equal(summary.source, 'conversation_summary');
  assert.equal(summary.provenance, 'conversation:conv-1');
  assert.ok(!summary.text.includes('1234'));
});

test('milestone-4: memory settings disable/enable, search, and metadata update over HTTP', async () => {
  const clock = makeClock();
  const rt = createAgentRuntime({
    env: { GEMINI_API_KEY: 'test', EV_SESSION_SECRET: SECRET, EV_OWNER_PASSPHRASE: PASS },
    now: clock.now,
    generate: async () => ({ text: 'Done.', functionCalls: [] }),
    logger: { error() {}, warn() {} },
  });
  rt.store.durable = true;
  const token = (await rt.api({ method: 'POST', pathname: '/api/agent/login', body: { passphrase: PASS }, ip: '1.1.1.1' })).json.token;

  const mem = await rt.store.addMemory('owner', 'Prefers Telugu news at 8am', { type: 'routine', importance: 7 });
  const searchRes = await rt.api({
    method: 'POST', pathname: '/api/agent/memory/search',
    headers: { authorization: `Bearer ${token}` },
    body: { query: 'Telugu news', limit: 5 }, ip: '1.1.1.1',
  });
  assert.equal(searchRes.status, 200);
  assert.equal(searchRes.json.memories[0].id, mem.id);
  assert.ok(searchRes.json.memories[0].whyUsed);

  const upd = await rt.api({
    method: 'POST', pathname: '/api/agent/memory/update',
    headers: { authorization: `Bearer ${token}` },
    body: { id: mem.id, importance: 9, type: 'preference' }, ip: '1.1.1.1',
  });
  assert.equal(upd.status, 200);

  const disable = await rt.api({
    method: 'POST', pathname: '/api/agent/memory/settings',
    headers: { authorization: `Bearer ${token}` },
    body: { enabled: false }, ip: '1.1.1.1',
  });
  assert.equal(disable.status, 200);
  assert.equal(disable.json.settings.enabled, false);
  assert.equal(await rt.store.addMemory('owner', 'Should not save while disabled'), null);
});
