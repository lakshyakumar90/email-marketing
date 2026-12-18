BEGIN;
ALTER TABLE leads ADD COLUMN IF NOT EXISTS pool text NOT NULL DEFAULT 'bulk';
ALTER TABLE lists ADD COLUMN IF NOT EXISTS pool text NOT NULL DEFAULT 'bulk';
ALTER TABLE csv_imports ADD COLUMN IF NOT EXISTS pool text NOT NULL DEFAULT 'bulk';

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_workspace_id_email_key;
DROP INDEX IF EXISTS leads_workspace_email_uniq;
DROP INDEX IF EXISTS leads_workspace_identity_uniq;

CREATE UNIQUE INDEX IF NOT EXISTS leads_workspace_pool_email_uniq
  ON leads (workspace_id, pool, email);
CREATE UNIQUE INDEX IF NOT EXISTS leads_workspace_pool_identity_uniq
  ON leads (workspace_id, pool, identity_id);
CREATE INDEX IF NOT EXISTS leads_workspace_pool_idx
  ON leads (workspace_id, pool, id);
CREATE INDEX IF NOT EXISTS lists_workspace_pool_idx
  ON lists (workspace_id, pool);
COMMIT;
