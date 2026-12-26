import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { looksSensitive } from './redact.mjs';
import { normalizeMemoryMeta, isMemoryExpired } from './memory.mjs';

const { Pool } = pg;
const DEVICE_ONLINE_MS = 90_000;
const iso = (value) => new Date(value).toISOString();
const dateParam = (value) => value == null ? null : new Date(value);

export class PostgresStore {
  durable = true;
  #pool;
  #waiters = new Map();

  constructor({ connectionString, pool, maxMemoriesPerUser = 100 } = {}) {
    if (!connectionString && !pool) throw new Error('DATABASE_URL is required for PostgreSQL storage.');
    this.#pool = pool || new Pool({
      connectionString,
      max: 8,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      application_name: 'ev-pa-agent',
    });
    this.maxMemoriesPerUser = maxMemoriesPerUser;
    this.#pool.on?.('error', (error) => {
      console.error('[agent] PostgreSQL pool error:', String(error?.code || 'connection failure').slice(0, 80));
    });
  }

  async initialize() {
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('ev-pa-agent-schema'))");
      await client.query(
        'CREATE TABLE IF NOT EXISTS ev_agent_schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
      );
      const migrationsDirectory = join(dirname(fileURLToPath(import.meta.url)), 'migrations');
      const migrations = [
        '001_agent_records.sql',
        '002_conversations.sql',
        '003_agent_extensions.sql',
        '004_routine_kind.sql',
      ];
      for (const [index, filename] of migrations.entries()) {
        const version = index + 1;
        const { rows } = await client.query('SELECT 1 FROM ev_agent_schema_migrations WHERE version = $1', [version]);
        if (rows.length) continue;
        const migration = await readFile(join(migrationsDirectory, filename), 'utf8');
        await client.query(migration);
        await client.query('INSERT INTO ev_agent_schema_migrations (version) VALUES ($1)', [version]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
    await this.recoverInterruptedTasks();
    await this.sweep();
  }

  async close() { await this.#pool.end(); }

  async recoverInterruptedTasks(now = Date.now()) {
    const { rows } = await this.#pool.query(
      "SELECT id, data FROM ev_agent_records WHERE kind = 'task' AND status = ANY($1::text[])",
      [['queued', 'running', 'planning', 'verifying']],
    );
    const recovered = [];
    for (const { id, data } of rows) {
      const inFlight = data._internal?.inFlightOp;
      const hasUnverifiedReceipt = Array.isArray(data.receipts) && data.receipts.some((r) => r.status === 'accepted' || r.status === 'unverified');
      const uncertainSideEffect = Boolean(inFlight?.sideEffects || hasUnverifiedReceipt);
      const finishedAt = new Date(now).toISOString();
      data.status = uncertainSideEffect ? 'unverified' : 'failed';
      data.canonicalStatus = data.status;
      data.taskState = data.status;
      data.finishedAt = finishedAt;
      data.pendingApprovalId = null;
      data.progress = { ...data.progress, phase: data.status };
      data.error = uncertainSideEffect
        ? {
          code: 'UNCERTAIN_SIDE_EFFECT_ON_RESTART',
          message: 'The backend restarted while a side-effecting action was in flight. Observe current state before retrying.',
        }
        : {
          code: 'BACKEND_RESTARTED',
          message: 'The backend restarted during this task, so EV cannot confirm its outcome. Review before starting it again.',
        };
      if (inFlight && Array.isArray(data.receipts)) {
        data.receipts.push({
          taskId: data.id,
          stepId: inFlight.stepId || inFlight.operationId,
          toolId: inFlight.tool,
          operationId: inFlight.operationId,
          status: uncertainSideEffect ? 'unverified' : 'failed',
          summary: `${inFlight.tool} interrupted by backend restart`,
          evidenceRef: null,
          startedAt: inFlight.startedAt || finishedAt,
          completedAt: finishedAt,
          retryable: false,
          errorCode: data.error.code,
          nextAction: uncertainSideEffect ? 'observe_before_retry' : 'new_task_required',
        });
      }
      data._internal = null;
      await this.#pool.query(
        "UPDATE ev_agent_records SET status = $2, updated_at = $3, data = $4::jsonb WHERE kind = 'task' AND id = $1 AND status = ANY($5::text[])",
        [id, data.status, new Date(finishedAt), JSON.stringify(data), ['queued', 'running', 'planning', 'verifying']],
      );
      await this.expireApprovalsForTask(id, 'expired', data.userId);
      recovered.push(data);
    }
    return recovered;
  }

  async #record(kind, id, ownerId) {
    const { rows } = await this.#pool.query(
      'SELECT data FROM ev_agent_records WHERE kind = $1 AND id = $2 AND ($3::text IS NULL OR owner_id = $3)',
      [kind, id, ownerId ?? null],
    );
    return rows[0]?.data ?? null;
  }

  async #write(kind, id, ownerId, data, { status = data.status ?? null, createdAt = data.createdAt, updatedAt = data.updatedAt ?? createdAt, expiresAt = null, tokenHash = null } = {}) {
    await this.#pool.query(
      `INSERT INTO ev_agent_records (kind, id, owner_id, status, created_at, updated_at, expires_at, token_hash, data)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
       ON CONFLICT (kind, id) DO UPDATE SET owner_id = EXCLUDED.owner_id, status = EXCLUDED.status,
         created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at, expires_at = EXCLUDED.expires_at,
         token_hash = EXCLUDED.token_hash, data = EXCLUDED.data`,
      [kind, id, ownerId, status, dateParam(createdAt), dateParam(updatedAt), dateParam(expiresAt), tokenHash, JSON.stringify(data)],
    );
    return data;
  }

  async createTask(task) {
    await this.sweep();
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO ev_agent_records (kind, id, owner_id, status, created_at, updated_at, data)
         VALUES ('task', $1, $2, $3, $4, $5, $6::jsonb)`,
        [task.id, task.userId, task.status, dateParam(task.createdAt), dateParam(task.updatedAt), JSON.stringify(task)],
      );
      await client.query('COMMIT');
      return task;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  async getTask(id, ownerId) { return this.#record('task', id, ownerId); }
  async getTaskByIdempotencyKey(ownerId, idempotencyKey) {
    if (!idempotencyKey) return null;
    const { rows } = await this.#pool.query(
      "SELECT data FROM ev_agent_records WHERE kind = 'task' AND owner_id = $1 AND data->>'idempotencyKey' = $2 LIMIT 1",
      [ownerId, idempotencyKey],
    );
    return rows[0]?.data ?? null;
  }
  async saveTask(task) {
    task.updatedAt = new Date().toISOString();
    return this.#write('task', task.id, task.userId, task, { status: task.status, createdAt: task.createdAt, updatedAt: task.updatedAt });
  }
  async listTasks(userId, limit = 30) {
    const { rows } = await this.#pool.query(
      "SELECT data FROM ev_agent_records WHERE kind = 'task' AND owner_id = $1 ORDER BY created_at DESC LIMIT $2",
      [userId, limit],
    );
    return rows.map((row) => row.data);
  }

  async createApproval(approval) {
    return this.#write('approval', approval.id, approval.userId, approval, {
      status: approval.status, createdAt: approval.createdAt, expiresAt: approval.expiresAt,
    });
  }
  async getApproval(id, ownerId) { return this.#record('approval', id, ownerId); }
  async saveApproval(approval) {
    return this.#write('approval', approval.id, approval.userId, approval, {
      status: approval.status, createdAt: approval.createdAt, expiresAt: approval.expiresAt,
    });
  }
  async claimApproval(id, userId, decision, now = Date.now()) {
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        "SELECT data FROM ev_agent_records WHERE kind = 'approval' AND id = $1 AND owner_id = $2 FOR UPDATE",
        [id, userId],
      );
      const approval = rows[0]?.data;
      if (!approval) {
        await client.query('ROLLBACK');
        return { ok: false, code: 'APPROVAL_NOT_FOUND' };
      }
      if (approval.status !== 'pending') {
        await client.query('ROLLBACK');
        return { ok: false, code: 'APPROVAL_ALREADY_RESOLVED', approval };
      }
      approval.decidedAt = new Date(now).toISOString();
      if (now > approval.expiresAt) approval.status = 'expired';
      else approval.status = decision === 'approve' ? 'approved' : 'rejected';
      await client.query(
        "UPDATE ev_agent_records SET status = $3, updated_at = $4, data = $5::jsonb WHERE kind = 'approval' AND id = $1 AND owner_id = $2",
        [id, userId, approval.status, new Date(now), JSON.stringify(approval)],
      );
      await client.query('COMMIT');
      return approval.status === 'expired'
        ? { ok: false, code: 'APPROVAL_EXPIRED', approval }
        : { ok: true, approval };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  async expireApprovalsForTask(taskId, status = 'expired', ownerId) {
    const { rows } = await this.#pool.query(
      "SELECT id, data FROM ev_agent_records WHERE kind = 'approval' AND status = 'pending' AND data->>'taskId' = $1 AND ($2::text IS NULL OR owner_id = $2)",
      [taskId, ownerId ?? null],
    );
    for (const { id, data } of rows) {
      data.status = status;
      data.decidedAt = new Date().toISOString();
      await this.#pool.query(
        "UPDATE ev_agent_records SET status = $2, updated_at = now(), data = $3::jsonb WHERE kind = 'approval' AND id = $1 AND status = 'pending' AND ($4::text IS NULL OR owner_id = $4)",
        [id, status, JSON.stringify(data), ownerId ?? null],
      );
    }
  }

  async addMemory(userId, text, meta = {}) {
    if (looksSensitive(text)) return null;
    const settings = await this.getMemorySettings(userId);
    if (!settings.enabled && meta.force !== true) return null;
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [userId]);
      const { rows: countRows } = await client.query(
        "SELECT count(*)::int AS count FROM ev_agent_records WHERE kind = 'memory' AND owner_id = $1 AND (expires_at IS NULL OR expires_at > now())",
        [userId],
      );
      if (countRows[0].count >= this.maxMemoriesPerUser) {
        await client.query('ROLLBACK');
        return null;
      }
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const normalized = normalizeMemoryMeta(meta, nowMs);
      const memory = { id: crypto.randomUUID(), text, ...normalized, createdAt: nowIso, updatedAt: nowIso, lastUsedAt: null };
      await client.query(
        `INSERT INTO ev_agent_records (kind, id, owner_id, status, created_at, updated_at, expires_at, data)
         VALUES ('memory', $1, $2, 'active', $3, $3, $4, $5::jsonb)`,
        [memory.id, userId, new Date(memory.createdAt), dateParam(memory.expiresAt), JSON.stringify(memory)],
      );
      await client.query('COMMIT');
      return memory;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  async listMemories(userId, { includeExpired = false } = {}) {
    const { rows } = await this.#pool.query(
      "SELECT data FROM ev_agent_records WHERE kind = 'memory' AND owner_id = $1 ORDER BY created_at",
      [userId],
    );
    const nowMs = Date.now();
    return rows.map((row) => row.data).filter((m) => includeExpired || !isMemoryExpired(m, nowMs));
  }
  async hasMemory(userId, id) {
    const { rowCount } = await this.#pool.query(
      "SELECT 1 FROM ev_agent_records WHERE kind = 'memory' AND owner_id = $1 AND id = $2",
      [userId, id],
    );
    return rowCount > 0;
  }
  async updateMemory(userId, id, textOrPatch) {
    const patch = typeof textOrPatch === 'string' ? { text: textOrPatch } : (textOrPatch || {});
    if (patch.text !== undefined && looksSensitive(patch.text)) return false;
    const existing = await this.#record('memory', id, userId);
    if (!existing) return false;
    const nowIso = new Date().toISOString();
    const updated = {
      ...existing,
      ...(patch.text !== undefined ? { text: patch.text } : {}),
      ...normalizeMemoryMeta({
        ...existing,
        ...patch,
        source: patch.source || 'owner_correction',
        userApproved: true,
        correctedAt: nowIso,
      }, Date.now()),
      updatedAt: nowIso,
    };
    const { rows } = await this.#pool.query(
      "UPDATE ev_agent_records SET updated_at = now(), expires_at = $3, data = $4::jsonb WHERE kind = 'memory' AND owner_id = $1 AND id = $2 RETURNING id",
      [userId, id, dateParam(updated.expiresAt), JSON.stringify(updated)],
    );
    return rows.length > 0;
  }
  async touchMemories(userId, ids = [], now = Date.now()) {
    if (!ids.length) return;
    const stamp = new Date(now).toISOString();
    await this.#pool.query(
      "UPDATE ev_agent_records SET data = jsonb_set(data, '{lastUsedAt}', to_jsonb($3::text)) WHERE kind = 'memory' AND owner_id = $1 AND id = ANY($2::text[])",
      [userId, ids, stamp],
    );
  }
  async getMemorySettings(userId) {
    const rec = await this.#record('audit', `memory-settings:${userId}`, userId);
    return rec ? { enabled: rec.enabled !== false, updatedAt: rec.updatedAt || null } : { enabled: true };
  }
  async setMemorySettings(userId, { enabled }) {
    const next = { id: `memory-settings:${userId}`, enabled: Boolean(enabled), updatedAt: new Date().toISOString() };
    await this.#write('audit', next.id, userId, next, { status: next.enabled ? 'enabled' : 'disabled', createdAt: next.updatedAt, updatedAt: next.updatedAt });
    return next;
  }
  async deleteMemory(userId, id) {
    const { rowCount } = await this.#pool.query(
      "DELETE FROM ev_agent_records WHERE kind = 'memory' AND owner_id = $1 AND id = $2",
      [userId, id],
    );
    return rowCount > 0;
  }

  async createConversation(ownerId, id, title = 'New conversation') {
    await this.#pool.query(
      `INSERT INTO ev_conversations (owner_id, id, title)
       VALUES ($1, $2, $3) ON CONFLICT (owner_id, id) DO NOTHING`,
      [ownerId, id, title],
    );
    return this.getConversation(ownerId, id);
  }

  async listConversations(ownerId, limit = 50) {
    const { rows } = await this.#pool.query(
      `SELECT c.id, c.title, c.created_at, c.updated_at, c.archived_at,
         count(m.id)::int AS message_count
       FROM ev_conversations c
       LEFT JOIN ev_conversation_messages m
         ON m.owner_id = c.owner_id AND m.conversation_id = c.id
       WHERE c.owner_id = $1
       GROUP BY c.owner_id, c.id
       ORDER BY c.updated_at DESC LIMIT $2`,
      [ownerId, limit],
    );
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
      archivedAt: row.archived_at ? iso(row.archived_at) : null,
      messageCount: row.message_count,
    }));
  }

  async getConversation(ownerId, id) {
    const { rows: conversations } = await this.#pool.query(
      `SELECT id, title, created_at, updated_at, archived_at
       FROM ev_conversations WHERE owner_id = $1 AND id = $2`,
      [ownerId, id],
    );
    const conversation = conversations[0];
    if (!conversation) return null;
    const { rows: messages } = await this.#pool.query(
      `SELECT id, role, content, created_at
       FROM ev_conversation_messages
       WHERE owner_id = $1 AND conversation_id = $2
       ORDER BY created_at, id`,
      [ownerId, id],
    );
    return {
      id: conversation.id,
      title: conversation.title,
      createdAt: iso(conversation.created_at),
      updatedAt: iso(conversation.updated_at),
      archivedAt: conversation.archived_at ? iso(conversation.archived_at) : null,
      messages: messages.map((message) => ({
        id: message.id,
        role: message.role,
        text: message.content,
        createdAt: iso(message.created_at),
      })),
    };
  }

  async appendConversationMessage(ownerId, conversationId, { id, role, text }) {
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: conversationRows } = await client.query(
        `SELECT id FROM ev_conversations
         WHERE owner_id = $1 AND id = $2 AND archived_at IS NULL FOR UPDATE`,
        [ownerId, conversationId],
      );
      if (!conversationRows.length) {
        await client.query('ROLLBACK');
        return null;
      }
      const { rows: inserted } = await client.query(
        `INSERT INTO ev_conversation_messages (owner_id, conversation_id, id, role, content)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (owner_id, conversation_id, id) DO NOTHING
         RETURNING id`,
        [ownerId, conversationId, id, role, text],
      );
      if (inserted.length) {
        await client.query(
          `UPDATE ev_conversations SET updated_at = now()
           WHERE owner_id = $1 AND id = $2`,
          [ownerId, conversationId],
        );
      }
      await client.query('COMMIT');
      return this.getConversation(ownerId, conversationId);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  async archiveConversation(ownerId, id) {
    const { rows } = await this.#pool.query(
      `UPDATE ev_conversations SET archived_at = COALESCE(archived_at, now()), updated_at = now()
       WHERE owner_id = $1 AND id = $2 RETURNING id`,
      [ownerId, id],
    );
    return rows.length > 0;
  }

  async deleteConversation(ownerId, id) {
    const { rowCount } = await this.#pool.query(
      'DELETE FROM ev_conversations WHERE owner_id = $1 AND id = $2',
      [ownerId, id],
    );
    return rowCount > 0;
  }

  async createPairing(pairing) {
    await this.#pool.query(
      "DELETE FROM ev_agent_records WHERE kind = 'pairing' AND owner_id = $1 AND (status <> 'pending' OR expires_at <= $2)",
      [pairing.userId, dateParam(pairing.createdAt)],
    );
    return this.#write('pairing', pairing.id, pairing.userId, pairing, {
      status: pairing.status, createdAt: pairing.createdAt, expiresAt: pairing.expiresAt,
    });
  }
  async consumePairing(codeHash, now = Date.now()) {
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        "SELECT id, data FROM ev_agent_records WHERE kind = 'pairing' AND status = 'pending' AND data->>'codeHash' = $1 FOR UPDATE",
        [codeHash],
      );
      const row = rows[0];
      if (!row) {
        await client.query('ROLLBACK');
        return null;
      }
      const pairing = row.data;
      if (pairing.expiresAt <= now) {
        pairing.status = 'expired';
        await client.query(
          "UPDATE ev_agent_records SET status = 'expired', updated_at = $2, data = $3::jsonb WHERE kind = 'pairing' AND id = $1",
          [row.id, new Date(now), JSON.stringify(pairing)],
        );
        await client.query('COMMIT');
        return null;
      }
      pairing.status = 'consumed';
      pairing.consumedAt = new Date(now).toISOString();
      await client.query(
        "UPDATE ev_agent_records SET status = 'consumed', updated_at = $2, data = $3::jsonb WHERE kind = 'pairing' AND id = $1",
        [row.id, new Date(now), JSON.stringify(pairing)],
      );
      await client.query('COMMIT');
      return pairing;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  async createDevice(device) {
    return this.#write('device', device.id, device.userId, device, {
      status: device.status, createdAt: device.createdAt, updatedAt: device.lastSeenAt, tokenHash: device.tokenHash,
    });
  }
  async getDevice(id) { return this.#record('device', id); }
  async getDeviceByTokenHash(tokenHash) {
    const { rows } = await this.#pool.query(
      "SELECT data FROM ev_agent_records WHERE kind = 'device' AND status = 'active' AND token_hash = $1",
      [tokenHash],
    );
    return rows[0]?.data ?? null;
  }
  async listDevices(userId) {
    const { rows } = await this.#pool.query(
      "SELECT data FROM ev_agent_records WHERE kind = 'device' AND owner_id = $1 ORDER BY created_at DESC",
      [userId],
    );
    return rows.map((row) => row.data);
  }
  async touchDevice(id, now = Date.now(), capabilities) {
    const device = await this.getDevice(id);
    if (!device || device.status !== 'active') return null;
    device.lastSeenAt = new Date(now).toISOString();
    if (capabilities) Object.assign(device, capabilities);
    const { rows } = await this.#pool.query(
      "UPDATE ev_agent_records SET status = 'active', updated_at = $2, data = $3::jsonb WHERE kind = 'device' AND id = $1 AND status = 'active' RETURNING id",
      [id, new Date(now), JSON.stringify(device)],
    );
    return rows.length ? device : null;
  }
  async hasConnectedDevice(userId) {
    const { rowCount } = await this.#pool.query(
      "SELECT 1 FROM ev_agent_records WHERE kind = 'device' AND owner_id = $1 AND status = 'active' AND data->>'platform' = 'android' AND (data->>'lastSeenAt')::timestamptz >= now() - interval '90 seconds' LIMIT 1",
      [userId],
    );
    return rowCount > 0;
  }
  async createDeviceCommand(command) {
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        "SELECT data FROM ev_agent_records WHERE kind = 'device' AND id = $1 AND owner_id = $2 AND status = 'active' FOR UPDATE",
        [command.deviceId, command.userId],
      );
      const device = rows[0]?.data;
      if (!device || !Number.isFinite(Date.parse(device.lastSeenAt || '')) ||
          command.createdAt - Date.parse(device.lastSeenAt) > DEVICE_ONLINE_MS) {
        await client.query('ROLLBACK');
        return null;
      }
      const queued = { ...command, status: 'queued', result: null };
      await client.query(
        `INSERT INTO ev_agent_records (kind, id, owner_id, status, created_at, updated_at, expires_at, data)
         VALUES ('device_command', $1, $2, 'queued', $3, $3, $4, $5::jsonb)`,
        [queued.id, queued.userId, dateParam(queued.createdAt), dateParam(queued.expiresAt), JSON.stringify(queued)],
      );
      await client.query('COMMIT');
      return queued;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  async claimNextDeviceCommand(deviceId, now = Date.now()) {
    const client = await this.#pool.connect();
    const expiredCommands = [];
    try {
      await client.query('BEGIN');
      for (;;) {
        const { rows } = await client.query(
          "SELECT id, data FROM ev_agent_records WHERE kind = 'device_command' AND status = 'queued' AND data->>'deviceId' = $1 ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED",
          [deviceId],
        );
        const row = rows[0];
        if (!row) {
          await client.query('COMMIT');
          expiredCommands.forEach((command) => this.#notifyDeviceCommand(command));
          return null;
        }
        const command = row.data;
        if (command.expiresAt <= now) {
          this.#finishDeviceCommand(command, {
            ok: false, error: { code: 'COMMAND_EXPIRED', message: 'The Android command expired before delivery.' }, verified: false,
          }, 'expired', now);
          await client.query(
            "UPDATE ev_agent_records SET status = 'expired', updated_at = $2, data = $3::jsonb WHERE kind = 'device_command' AND id = $1",
            [row.id, new Date(now), JSON.stringify(command)],
          );
          expiredCommands.push(command);
          continue;
        }
        command.status = 'dispatched';
        command.dispatchedAt = new Date(now).toISOString();
        await client.query(
          "UPDATE ev_agent_records SET status = 'dispatched', updated_at = $2, data = $3::jsonb WHERE kind = 'device_command' AND id = $1",
          [row.id, new Date(now), JSON.stringify(command)],
        );
        await client.query('COMMIT');
        expiredCommands.forEach((expired) => this.#notifyDeviceCommand(expired));
        return { id: command.id, ...(command.operationId ? { operationId: command.operationId } : {}), ...(command.taskId ? { taskId: command.taskId } : {}), action: command.action, arguments: command.arguments, expiresAt: command.expiresAt };
      }
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  async completeDeviceCommand(deviceId, id, result, now = Date.now()) {
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        "SELECT data FROM ev_agent_records WHERE kind = 'device_command' AND id = $1 AND data->>'deviceId' = $2 AND status = 'dispatched' FOR UPDATE",
        [id, deviceId],
      );
      const command = rows[0]?.data;
      if (!command) { await client.query('ROLLBACK'); return false; }
      this.#finishDeviceCommand(command, result, result.ok ? 'completed' : 'failed', now);
      await client.query(
        "UPDATE ev_agent_records SET status = $2, updated_at = $3, data = $4::jsonb WHERE kind = 'device_command' AND id = $1",
        [id, command.status, new Date(now), JSON.stringify(command)],
      );
      await client.query('COMMIT');
      this.#notifyDeviceCommand(command);
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  async waitForDeviceCommand(id, { signal, timeoutMs = 30_000 } = {}) {
    const { rows } = await this.#pool.query(
      "SELECT data FROM ev_agent_records WHERE kind = 'device_command' AND id = $1",
      [id],
    );
    const command = rows[0]?.data;
    if (!command) return null;
    if (['completed', 'failed', 'expired', 'cancelled'].includes(command.status)) return command.result;
    return new Promise((resolve) => {
      let timer;
      const finish = (result) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.#waiters.delete(id);
        resolve(result);
      };
      const onAbort = () => {
        void this.cancelDeviceCommand(id).then(async (cancelled) => {
          if (cancelled) {
            finish({ ok: false, error: { code: 'CANCELLED', message: 'Android command was cancelled.' }, verified: false });
            return;
          }
          const latest = await this.#pool.query(
            "SELECT data FROM ev_agent_records WHERE kind = 'device_command' AND id = $1",
            [id],
          );
          finish(latest.rows[0]?.data?.result ?? {
            ok: false, error: { code: 'COMMAND_NOT_PENDING', message: 'The Android command is no longer pending.' }, verified: false,
          });
        }).catch(() => finish({
          ok: false,
          error: { code: 'STORAGE_UNAVAILABLE', message: 'EV could not confirm the Android command outcome because storage is unavailable.' },
          verified: false,
        }));
      };
      this.#waiters.set(id, finish);
      timer = setTimeout(async () => {
        try {
          const currentResult = await this.#pool.query(
            "SELECT data FROM ev_agent_records WHERE kind = 'device_command' AND id = $1",
            [id],
          );
          const current = currentResult.rows[0]?.data;
          if (current && ['queued', 'dispatched'].includes(current.status)) {
            const expired = await this.#transitionDeviceCommand(
              id,
              'expired',
              { ok: false, error: { code: 'COMMAND_TIMEOUT', message: 'The Android device did not complete the command in time.' }, verified: false },
            );
            finish(expired?.result ?? current.result ?? null);
            return;
          }
          finish(current?.result ?? null);
        } catch {
          finish({
            ok: false,
            error: { code: 'STORAGE_UNAVAILABLE', message: 'EV could not confirm the Android command outcome because storage is unavailable.' },
            verified: false,
          });
        }
      }, timeoutMs);
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    });
  }
  async cancelDeviceCommand(id) {
    return Boolean(await this.#transitionDeviceCommand(
      id,
      'cancelled',
      { ok: false, error: { code: 'CANCELLED', message: 'Android command was cancelled.' }, verified: false },
    ));
  }
  async deleteDeviceCommand(id) {
    const { rowCount } = await this.#pool.query(
      "DELETE FROM ev_agent_records WHERE kind = 'device_command' AND id = $1 AND status = ANY($2::text[])",
      [id, ['completed', 'failed', 'expired', 'cancelled']],
    );
    return rowCount > 0;
  }
  #finishDeviceCommand(command, result, status, now = Date.now()) {
    command.status = status;
    command.finishedAt = new Date(now).toISOString();
    command.result = result;
  }
  #notifyDeviceCommand(command) {
    this.#waiters.get(command.id)?.(command.result);
  }
  async #transitionDeviceCommand(id, status, result, now = Date.now()) {
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        "SELECT data FROM ev_agent_records WHERE kind = 'device_command' AND id = $1 AND status = ANY($2::text[]) FOR UPDATE",
        [id, ['queued', 'dispatched']],
      );
      const command = rows[0]?.data;
      if (!command) {
        await client.query('ROLLBACK');
        return null;
      }
      this.#finishDeviceCommand(command, result, status, now);
      await client.query(
        "UPDATE ev_agent_records SET status = $2, updated_at = $3, data = $4::jsonb WHERE kind = 'device_command' AND id = $1",
        [id, status, new Date(now), JSON.stringify(command)],
      );
      await client.query('COMMIT');
      this.#notifyDeviceCommand(command);
      return command;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
  async revokeDevice(userId, id, now = Date.now()) {
    const client = await this.#pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        "SELECT data FROM ev_agent_records WHERE kind = 'device' AND owner_id = $1 AND id = $2 AND status = 'active' FOR UPDATE",
        [userId, id],
      );
      const device = rows[0]?.data;
      if (!device) { await client.query('ROLLBACK'); return false; }
      device.status = 'revoked';
      device.tokenHash = null;
      device.revokedAt = new Date(now).toISOString();
      await client.query(
        "UPDATE ev_agent_records SET status = 'revoked', updated_at = $3, token_hash = NULL, data = $4::jsonb WHERE kind = 'device' AND id = $1 AND owner_id = $2",
        [id, userId, new Date(now), JSON.stringify(device)],
      );
      const { rows: commands } = await client.query(
        "SELECT id, data FROM ev_agent_records WHERE kind = 'device_command' AND owner_id = $1 AND data->>'deviceId' = $2 AND status = ANY($3::text[]) FOR UPDATE",
        [userId, id, ['queued', 'dispatched']],
      );
      const completedCommands = [];
      for (const row of commands) {
        const command = row.data;
        this.#finishDeviceCommand(command, {
          ok: false, error: { code: 'DEVICE_REVOKED', message: 'The paired Android device was revoked.' }, verified: false,
        }, 'cancelled', now);
        await client.query(
          "UPDATE ev_agent_records SET status = 'cancelled', updated_at = $2, data = $3::jsonb WHERE kind = 'device_command' AND id = $1",
          [row.id, new Date(now), JSON.stringify(command)],
        );
        completedCommands.push(command);
      }
      await client.query('COMMIT');
      completedCommands.forEach((command) => this.#notifyDeviceCommand(command));
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }

  async createSchedule(schedule) {
    return this.#write('schedule', schedule.id, schedule.userId, schedule, {
      status: schedule.status, createdAt: schedule.createdAt, updatedAt: schedule.updatedAt,
    });
  }
  async getSchedule(id, ownerId) { return this.#record('schedule', id, ownerId); }
  async saveSchedule(schedule) {
    schedule.updatedAt = new Date().toISOString();
    return this.#write('schedule', schedule.id, schedule.userId, schedule, {
      status: schedule.status, createdAt: schedule.createdAt, updatedAt: schedule.updatedAt,
    });
  }
  async listSchedules(ownerId) {
    const { rows } = ownerId
      ? await this.#pool.query("SELECT data FROM ev_agent_records WHERE kind = 'schedule' AND owner_id = $1 ORDER BY created_at DESC", [ownerId])
      : await this.#pool.query("SELECT data FROM ev_agent_records WHERE kind = 'schedule' ORDER BY created_at DESC");
    return rows.map((r) => r.data);
  }
  async createScheduleRun(run) {
    try {
      await this.#pool.query(
        `INSERT INTO ev_agent_records (kind, id, owner_id, status, created_at, updated_at, data)
         VALUES ('schedule_run', $1, $2, $3, $4, $4, $5::jsonb)`,
        [run.id, run.userId, run.status, dateParam(run.startedAt), JSON.stringify(run)],
      );
      return run;
    } catch (e) {
      if (e?.code === '23505') return null; // unique idempotencyKey conflict
      throw e;
    }
  }
  async saveScheduleRun(run) {
    return this.#write('schedule_run', run.id, run.userId, run, {
      status: run.status, createdAt: run.startedAt, updatedAt: run.finishedAt || run.startedAt,
    });
  }
  async listScheduleRuns(ownerId, scheduleId, limit = 30) {
    const { rows } = await this.#pool.query(
      "SELECT data FROM ev_agent_records WHERE kind = 'schedule_run' AND owner_id = $1 AND ($2::text IS NULL OR data->>'scheduleId' = $2) ORDER BY created_at DESC LIMIT $3",
      [ownerId, scheduleId ?? null, limit],
    );
    return rows.map((r) => r.data);
  }

  async getNotificationSettings(ownerId) {
    const rec = await this.#record('audit', `notification-settings:${ownerId}`, ownerId);
    return rec ? { enabled: rec.enabled === true, allowContextRead: rec.allowContextRead === true, updatedAt: rec.updatedAt || null } : { enabled: false, allowContextRead: false };
  }
  async setNotificationSettings(ownerId, { enabled, allowContextRead }) {
    const next = { id: `notification-settings:${ownerId}`, enabled: Boolean(enabled), allowContextRead: Boolean(allowContextRead), updatedAt: new Date().toISOString() };
    await this.#write('audit', next.id, ownerId, next, { status: next.enabled ? 'enabled' : 'disabled', createdAt: next.updatedAt, updatedAt: next.updatedAt });
    return { enabled: next.enabled, allowContextRead: next.allowContextRead, updatedAt: next.updatedAt };
  }
  async addNotification(ownerId, item) {
    await this.#write('notification', item.id, ownerId, item, { status: 'active', createdAt: item.receivedAt, updatedAt: item.receivedAt });
    return item;
  }
  async listNotifications(ownerId, limit = 20) {
    const { rows } = await this.#pool.query(
      "SELECT data FROM ev_agent_records WHERE kind = 'notification' AND owner_id = $1 ORDER BY created_at DESC LIMIT $2",
      [ownerId, limit],
    );
    return rows.map((r) => r.data);
  }
  async clearNotifications(ownerId) {
    await this.#pool.query("DELETE FROM ev_agent_records WHERE kind = 'notification' AND owner_id = $1", [ownerId]);
    return true;
  }

  async listAppNotes(ownerId) {
    const { rows } = await this.#pool.query(
      "SELECT data FROM ev_agent_records WHERE kind = 'audit' AND owner_id = $1 AND data->>'recordType' = 'app_note' ORDER BY updated_at DESC",
      [ownerId],
    );
    return rows.map((r) => r.data);
  }
  async setAppNote(ownerId, app, noteText) {
    const cleanApp = String(app || '').trim().slice(0, 120);
    const cleanText = String(noteText || '').trim().slice(0, 200);
    if (!cleanApp || !cleanText || looksSensitive(cleanText)) return null;
    const key = cleanApp.toLowerCase();
    const id = `app-note:${ownerId}:${key}`;
    const existing = await this.#record('audit', id, ownerId);
    if (!existing) {
      const current = await this.listAppNotes(ownerId);
      if (current.length >= 10) return null;
    }
    const notes = existing?.notes ? [...existing.notes] : [];
    if (notes.length >= 5) return null;
    notes.push(cleanText);
    const nowIso = new Date().toISOString();
    const entry = { id, recordType: 'app_note', app: existing?.app || cleanApp, notes, updatedAt: nowIso };
    await this.#write('audit', id, ownerId, entry, { status: 'active', createdAt: nowIso, updatedAt: nowIso });
    return entry;
  }
  async deleteAppNotes(ownerId, app) {
    const id = `app-note:${ownerId}:${String(app || '').trim().toLowerCase()}`;
    const { rowCount } = await this.#pool.query("DELETE FROM ev_agent_records WHERE kind = 'audit' AND id = $1 AND owner_id = $2", [id, ownerId]);
    return rowCount > 0;
  }

  async createRoutine(routine) {
    const data = { ...routine, recordType: 'routine' };
    await this.#write('routine', data.id, data.userId, data, { status: 'active', createdAt: data.createdAt, updatedAt: data.updatedAt || data.createdAt });
    return data;
  }
  async getRoutine(id, ownerId) {
    const rec = await this.#record('routine', id, ownerId);
    return rec || null;
  }
  async listRoutines(ownerId) {
    const { rows } = await this.#pool.query(
      "SELECT data FROM ev_agent_records WHERE kind = 'routine' AND owner_id = $1 ORDER BY updated_at DESC",
      [ownerId],
    );
    return rows.map((r) => r.data);
  }
  async deleteRoutine(id, ownerId) {
    const { rowCount } = await this.#pool.query(
      "DELETE FROM ev_agent_records WHERE kind = 'routine' AND id = $1 AND owner_id = $2",
      [id, ownerId],
    );
    return rowCount > 0;
  }

  async sweep() {
    await this.#pool.query(
      "DELETE FROM ev_agent_records WHERE kind = 'pairing' AND (status <> 'pending' OR expires_at <= now())",
    );
    await this.#pool.query(
      "DELETE FROM ev_agent_records WHERE kind = 'memory' AND expires_at IS NOT NULL AND expires_at <= now()",
    );
  }
}
