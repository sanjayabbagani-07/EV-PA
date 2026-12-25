# Migration 004: Dedicated `routine` Record Kind

- **File:** `backend/agent/migrations/004_routine_kind.sql`
- **Registered in:** `backend/agent/postgres-store.mjs` (`PostgresStore.initialize()`, version `4`)
- **Non-colliding:** Uses version `004` rather than replacing `003_agent_extensions.sql`.

## What It Does

1. Replaces `ev_agent_records_kind_check` to include `'routine'` alongside all existing kinds (`'task'`, `'approval'`, `'memory'`, `'pairing'`, `'device'`, `'device_command'`, `'schedule'`, `'schedule_run'`, `'notification'`, `'audit'`).
2. Migrates any existing routine records previously stored under `kind = 'audit'` with `data->>'recordType' = 'routine'` to `kind = 'routine'`. Genuine `audit` records (such as `app_note`) are untouched.
3. Creates partial index `ev_agent_records_routine_owner_idx` on `(owner_id, updated_at DESC) WHERE kind = 'routine'`.

## Safety & Repeatability

- Safe inside the advisory-locked transaction in `PostgresStore.initialize()`.
- Idempotent: verified under concurrent `PostgresStore.initialize()` startup and repeated SQL execution against live **PostgreSQL 16.16**.

## Rollback Procedure (If Reverting to Pre-004 Code)

Run in a transaction before deploying pre-004 backend code:

```sql
BEGIN;
UPDATE ev_agent_records
  SET kind = 'audit'
  WHERE kind = 'routine';
DROP INDEX IF EXISTS ev_agent_records_routine_owner_idx;
ALTER TABLE ev_agent_records DROP CONSTRAINT IF EXISTS ev_agent_records_kind_check;
ALTER TABLE ev_agent_records ADD CONSTRAINT ev_agent_records_kind_check
  CHECK (kind IN ('task', 'approval', 'memory', 'pairing', 'device', 'device_command', 'schedule', 'schedule_run', 'notification', 'audit'));
DELETE FROM ev_agent_schema_migrations WHERE version = 4;
COMMIT;
```

> Always take a PostgreSQL backup before running schema migrations or rollbacks against production.
