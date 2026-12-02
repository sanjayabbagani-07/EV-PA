CREATE TABLE IF NOT EXISTS ev_agent_records (
  kind text NOT NULL CHECK (kind IN ('task', 'approval', 'memory', 'pairing', 'device', 'device_command')),
  id text NOT NULL,
  owner_id text NOT NULL,
  status text,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  expires_at timestamptz,
  token_hash text,
  data jsonb NOT NULL,
  PRIMARY KEY (kind, id)
);

CREATE INDEX IF NOT EXISTS ev_agent_records_owner_created_idx
  ON ev_agent_records (kind, owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ev_agent_records_expiry_idx
  ON ev_agent_records (kind, expires_at)
  WHERE expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS ev_agent_records_status_created_idx
  ON ev_agent_records (kind, status, created_at)
  WHERE status IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ev_agent_records_token_hash_idx
  ON ev_agent_records (token_hash)
  WHERE token_hash IS NOT NULL;
