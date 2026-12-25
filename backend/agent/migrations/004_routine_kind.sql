-- Migration 004: Give routines their own record kind ('routine') instead of overloading 'audit'.
-- Migrates any pre-existing routine rows stored under kind = 'audit' with data->>'recordType' = 'routine'.

ALTER TABLE ev_agent_records DROP CONSTRAINT IF EXISTS ev_agent_records_kind_check;
ALTER TABLE ev_agent_records ADD CONSTRAINT ev_agent_records_kind_check
  CHECK (kind IN ('task', 'approval', 'memory', 'pairing', 'device', 'device_command', 'schedule', 'schedule_run', 'notification', 'audit', 'routine'));

UPDATE ev_agent_records
  SET kind = 'routine'
  WHERE kind = 'audit' AND data->>'recordType' = 'routine';

CREATE INDEX IF NOT EXISTS ev_agent_records_routine_owner_idx
  ON ev_agent_records (owner_id, updated_at DESC)
  WHERE kind = 'routine';
