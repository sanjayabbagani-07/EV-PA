import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PostgresStore } from '../postgres-store.mjs';

test('PostgreSQL connection errors are surfaced to callers', async () => {
  const store = new PostgresStore({
    pool: {
      connect: async () => { throw new Error('test database unavailable'); },
      end: async () => {},
    },
  });
  await assert.rejects(store.initialize(), /test database unavailable/);
  await store.close();
});

test('PostgreSQL migrations are idempotent under concurrent startup', {
  skip: !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL to run PostgreSQL migration tests.',
}, async () => {
  const first = new PostgresStore({ connectionString: process.env.TEST_DATABASE_URL });
  const second = new PostgresStore({ connectionString: process.env.TEST_DATABASE_URL });
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await Promise.all([first.initialize(), second.initialize()]);
    const { rows } = await pool.query('SELECT version FROM ev_agent_schema_migrations ORDER BY version');
    assert.deepEqual(rows.map(({ version }) => version), [1, 2, 3, 4]);
  } finally {
    await Promise.all([first.close(), second.close(), pool.end()]);
  }
});

test('PostgreSQL migration 004 safely migrates legacy audit-kind routines, preserves audit rows, and is repeatable', {
  skip: !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL to run PostgreSQL migration tests.',
}, async () => {
  const { readFile } = await import('node:fs/promises');
  const { dirname, join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), '../migrations');
  const migrationSql = await readFile(join(migrationsDir, '004_routine_kind.sql'), 'utf8');

  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const store = new PostgresStore({ connectionString: process.env.TEST_DATABASE_URL });
  const suffix = crypto.randomUUID();
  const ownerId = `routine-test-${suffix}`;
  const legacyRoutineId = `legacy-routine-${suffix}`;
  const realAuditId = `audit-entry-${suffix}`;
  const nowIso = new Date().toISOString();
  try {
    await store.initialize();
    // Simulate a pre-004 routine row stored under kind='audit' alongside a genuine audit row.
    await pool.query(
      "INSERT INTO ev_agent_records (kind, id, owner_id, status, data, created_at, updated_at) VALUES ('audit', $1, $2, 'active', $3::jsonb, $4, $4)",
      [legacyRoutineId, ownerId, JSON.stringify({ id: legacyRoutineId, userId: ownerId, recordType: 'routine', title: 'Legacy Routine', steps: ['Get time'], timeZone: 'UTC', createdAt: nowIso, updatedAt: nowIso }), nowIso],
    );
    await pool.query(
      "INSERT INTO ev_agent_records (kind, id, owner_id, status, data, created_at, updated_at) VALUES ('audit', $1, $2, 'active', $3::jsonb, $4, $4)",
      [realAuditId, ownerId, JSON.stringify({ id: realAuditId, recordType: 'app_note', app: 'YouTube', notes: ['Keep'] }), nowIso],
    );

    // Apply migration 004 twice to confirm repeatability / idempotency.
    await pool.query(migrationSql);
    await pool.query(migrationSql);

    const moved = await store.getRoutine(legacyRoutineId, ownerId);
    assert.equal(moved?.title, 'Legacy Routine');

    const auditCheck = await pool.query("SELECT kind FROM ev_agent_records WHERE id = $1 AND owner_id = $2", [realAuditId, ownerId]);
    assert.equal(auditCheck.rows[0]?.kind, 'audit');

    const freshId = crypto.randomUUID();
    const created = await store.createRoutine({ id: freshId, userId: ownerId, title: 'Morning', steps: ['Check weather'], timeZone: 'Asia/Kolkata', createdAt: nowIso, updatedAt: nowIso });
    assert.equal(created.id, freshId);
    const listed = await store.listRoutines(ownerId);
    assert.equal(listed.length, 2);
    assert.equal(await store.deleteRoutine(freshId, ownerId), true);
    assert.equal(await store.getRoutine(freshId, ownerId), null);
    assert.equal(await store.deleteRoutine(legacyRoutineId, ownerId), true);
  } finally {
    await pool.query('DELETE FROM ev_agent_records WHERE owner_id = $1', [ownerId]);
    await Promise.all([store.close(), pool.end()]);
  }
});

test('PostgreSQL memory survives a new store instance and stays owner-scoped', {
  skip: !process.env.TEST_DATABASE_URL && 'Set TEST_DATABASE_URL to run PostgreSQL persistence tests.',
}, async () => {
  const id = crypto.randomUUID();
  const conversationId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  const taskId = crypto.randomUUID();
  const approvalId = crypto.randomUUID();
  const deviceId = crypto.randomUUID();
  const commandId = crypto.randomUUID();
  const ownerId = `test-${id}`;
  const createdAt = new Date().toISOString();
  const task = { id: taskId, userId: ownerId, status: 'completed', createdAt, updatedAt: createdAt, progress: { phase: 'completed' } };
  const approval = {
    id: approvalId, userId: ownerId, taskId, status: 'pending', createdAt,
    expiresAt: Date.now() + 60_000,
  };
  const device = {
    id: deviceId, userId: ownerId, name: 'EV test device', platform: 'android',
    tokenHash: `hash-${id}`, status: 'active', createdAt, lastSeenAt: createdAt,
  };
  const first = new PostgresStore({ connectionString: process.env.TEST_DATABASE_URL });
  let memory;
  try {
    await first.initialize();
    memory = await first.addMemory(ownerId, 'I prefer green tea');
    assert.ok(memory);
    assert.deepEqual(await first.listMemories(`other-${id}`), []);
    await first.createTask(task);
    await first.createApproval(approval);
    await first.createDevice(device);
    await first.createDeviceCommand({
      id: commandId, userId: ownerId, deviceId, action: 'open_app',
      arguments: { packageName: 'com.example.maps' },
      createdAt: Date.now(), expiresAt: Date.now() + 60_000,
    });
    const claimed = await first.claimNextDeviceCommand(deviceId);
    assert.equal(claimed.id, commandId);
    assert.equal(await first.completeDeviceCommand(deviceId, commandId, { ok: true, verified: true }), true);
    assert.deepEqual(await first.waitForDeviceCommand(commandId), { ok: true, verified: true });
    await first.createConversation(ownerId, conversationId, 'Test conversation');
    const savedMessage = {
      id: messageId, role: 'user', text: 'Keep this conversation after restart',
    };
    await first.appendConversationMessage(ownerId, conversationId, savedMessage);
    await first.appendConversationMessage(ownerId, conversationId, savedMessage);
    await assert.rejects(first.appendConversationMessage(ownerId, conversationId, {
      id: crypto.randomUUID(), role: 'system', text: 'Invalid role must roll back',
    }), /check constraint/i);
    assert.equal((await first.getConversation(ownerId, conversationId)).messages.length, 1);
    await first.createConversation(`other-${id}`, conversationId, 'Another owner');
    await first.createDevice({ ...device, id: crypto.randomUUID(), userId: `other-${id}`, tokenHash: `other-${id}` });
  } finally {
    await first.close();
  }

  const restarted = new PostgresStore({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await restarted.initialize();
    assert.deepEqual((await restarted.listMemories(ownerId)).map(({ text }) => text), ['I prefer green tea']);
    assert.equal(await restarted.updateMemory(`other-${id}`, memory.id, 'Changed by another owner'), false);
    assert.equal((await restarted.getTask(taskId, ownerId)).id, taskId);
    assert.equal(await restarted.getTask(taskId, `other-${id}`), null);
    assert.equal((await restarted.getApproval(approvalId, ownerId)).id, approvalId);
    assert.deepEqual((await restarted.claimApproval(approvalId, `other-${id}`, 'approve')).code, 'APPROVAL_NOT_FOUND');
    assert.equal((await restarted.claimApproval(approvalId, ownerId, 'approve')).approval.status, 'approved');
    assert.deepEqual((await restarted.listDevices(ownerId)).map(({ id: savedId }) => savedId), [deviceId]);
    assert.equal((await restarted.listDevices(`other-${id}`)).length, 1);
    const pendingCommandId = crypto.randomUUID();
    await restarted.createDeviceCommand({
      id: pendingCommandId, userId: ownerId, deviceId, action: 'open_app',
      arguments: { packageName: 'com.example.notes' },
      createdAt: Date.now(), expiresAt: Date.now() + 60_000,
    });
    const restored = await restarted.getConversation(ownerId, conversationId);
    assert.equal(restored.title, 'Test conversation');
    assert.deepEqual(restored.messages.map(({ text }) => text), ['Keep this conversation after restart']);
    assert.equal((await restarted.getConversation(`other-${id}`, conversationId)).title, 'Another owner');
    assert.equal(await restarted.deleteConversation(`other-${id}`, conversationId), true);
    assert.ok(await restarted.getConversation(ownerId, conversationId), 'deleting another owner’s row must not remove this conversation');
    assert.equal(await restarted.revokeDevice(ownerId, deviceId), true);
    assert.equal((await restarted.listDevices(ownerId))[0].status, 'revoked');
    assert.equal((await restarted.waitForDeviceCommand(pendingCommandId)).error.code, 'DEVICE_REVOKED');
    assert.equal(await restarted.deleteMemory(ownerId, memory.id), true);
  } finally {
    await restarted.close();
  }
});
