-- Migration 003: Extend ev_agent_records kinds for durable schedules, runs, notifications, and audit logs,
-- plus idempotency key indexing for tasks and schedule runs.

ALTER TABLE ev_agent_records DROP CONSTRAINT IF EXISTS ev_agent_records_kind_check;
ALTER TABLE ev_agent_records ADD CONSTRAINT ev_agent_records_kind_check
  CHECK (kind IN ('task', 'approval', 'memory', 'pairing', 'device', 'device_command', 'schedule', 'schedule_run', 'notification', 'audit'));

CREATE UNIQUE INDEX IF NOT EXISTS ev_agent_records_task_idempotency_idx
  ON ev_agent_records (owner_id, (data->>'idempotencyKey'))
  WHERE kind = 'task' AND data->>'idempotencyKey' IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ev_agent_records_schedule_run_idempotency_idx
  ON ev_agent_records (owner_id, (data->>'idempotencyKey'))
  WHERE kind = 'schedule_run' AND data->>'idempotencyKey' IS NOT NULL;
