CREATE TABLE IF NOT EXISTS reply_read_states (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reply_id uuid NOT NULL REFERENCES replies(id) ON DELETE CASCADE,
  is_read boolean NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  PRIMARY KEY (workspace_id, user_id, reply_id)
);

INSERT INTO reply_read_states (workspace_id, user_id, reply_id, is_read)
SELECT r.workspace_id, first_admin.id, r.id, true
FROM replies r
JOIN LATERAL (
  SELECT id FROM users
  WHERE workspace_id = r.workspace_id AND role IN ('owner', 'admin')
  ORDER BY created_at, id
  LIMIT 1
) first_admin ON true
WHERE r.is_read
ON CONFLICT DO NOTHING;
