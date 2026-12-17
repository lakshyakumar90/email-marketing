CREATE TABLE IF NOT EXISTS executive_resource_grants (
  workspace_id uuid NOT NULL,
  member_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sender','template')),
  resource_id uuid NOT NULL,
  PRIMARY KEY (workspace_id, member_id, kind, resource_id),
  FOREIGN KEY (workspace_id, member_id) REFERENCES users(workspace_id, id) ON DELETE CASCADE
);

ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS dispatch_completed_at timestamptz;
ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS scheduled_send_at timestamptz;
CREATE INDEX IF NOT EXISTS campaign_reconcile_idx ON campaign_recipients(campaign_id, status, id);

CREATE TABLE IF NOT EXISTS csv_import_staged_rows (
  import_id uuid NOT NULL REFERENCES csv_imports(id) ON DELETE CASCADE,
  row_number integer NOT NULL,
  fields jsonb NOT NULL,
  PRIMARY KEY (import_id, row_number)
);

ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS next_reconcile_at timestamptz;
CREATE INDEX IF NOT EXISTS campaigns_reconcile_wake_idx
  ON campaigns(next_reconcile_at, id) WHERE status = 'running';
