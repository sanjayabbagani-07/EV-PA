ALTER TABLE ev_agent_records
  DROP CONSTRAINT IF EXISTS ev_agent_records_kind_check;

ALTER TABLE ev_agent_records
  ADD CONSTRAINT ev_agent_records_kind_check
  CHECK (kind IN ('task', 'approval', 'memory', 'pairing', 'device', 'device_command', 'routine'));

CREATE INDEX IF NOT EXISTS ev_agent_routines_due_idx
  ON ev_agent_records (owner_id, (data->>'nextRunAt'))
  WHERE kind = 'routine' AND status = 'active';
