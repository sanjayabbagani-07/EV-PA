CREATE TABLE IF NOT EXISTS ev_conversations (
  id uuid NOT NULL,
  owner_id text NOT NULL,
  title text NOT NULL DEFAULT 'New conversation',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (owner_id, id)
);

CREATE INDEX IF NOT EXISTS ev_conversations_owner_updated_idx
  ON ev_conversations (owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS ev_conversation_messages (
  id uuid NOT NULL,
  owner_id text NOT NULL,
  conversation_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 12000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, conversation_id, id),
  FOREIGN KEY (owner_id, conversation_id)
    REFERENCES ev_conversations (owner_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS ev_conversation_messages_order_idx
  ON ev_conversation_messages (owner_id, conversation_id, created_at, id);
