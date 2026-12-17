BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'users'::regclass AND conname = 'users_workspace_id_id_unique') THEN RETURN; END IF;
ALTER TABLE users ADD CONSTRAINT users_workspace_id_id_unique UNIQUE (workspace_id, id);
ALTER TABLE leads ADD COLUMN owner_id uuid;
ALTER TABLE lists ADD COLUMN owner_id uuid;
ALTER TABLE campaigns ADD COLUMN owner_id uuid;

ALTER TABLE leads ADD CONSTRAINT leads_workspace_owner_fk FOREIGN KEY (workspace_id, owner_id) REFERENCES users(workspace_id, id);
ALTER TABLE lists ADD CONSTRAINT lists_workspace_owner_fk FOREIGN KEY (workspace_id, owner_id) REFERENCES users(workspace_id, id);
ALTER TABLE campaigns ADD CONSTRAINT campaigns_workspace_owner_fk FOREIGN KEY (workspace_id, owner_id) REFERENCES users(workspace_id, id);

CREATE INDEX leads_workspace_owner_cursor_idx ON leads(workspace_id, owner_id, id);
CREATE INDEX lists_workspace_owner_cursor_idx ON lists(workspace_id, owner_id, id);
CREATE INDEX campaigns_workspace_owner_cursor_idx ON campaigns(workspace_id, owner_id, id);

CREATE TABLE ownership_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  lead_id uuid REFERENCES leads(id) ON DELETE SET NULL,
  previous_owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

END $$;

COMMIT;

CREATE TABLE IF NOT EXISTS executive_export_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  list_id uuid REFERENCES lists(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION check_list_membership_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM list_leads m
    JOIN lists l ON l.id = m.list_id
    JOIN leads p ON p.id = m.lead_id
    WHERE (TG_TABLE_NAME = 'list_leads' AND m.list_id = (to_jsonb(NEW)->>'list_id')::uuid
      AND m.lead_id = (to_jsonb(NEW)->>'lead_id')::uuid
      OR TG_TABLE_NAME = 'leads' AND m.lead_id = (to_jsonb(NEW)->>'id')::uuid
      OR TG_TABLE_NAME = 'lists' AND m.list_id = (to_jsonb(NEW)->>'id')::uuid)
      AND (l.workspace_id <> p.workspace_id OR l.owner_id IS DISTINCT FROM p.owner_id)
  ) THEN
    RAISE EXCEPTION 'A list and prospect must share a workspace and owner' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS list_membership_owner_check ON list_leads;
CREATE CONSTRAINT TRIGGER list_membership_owner_check
  AFTER INSERT OR UPDATE ON list_leads DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_list_membership_owner();

DROP TRIGGER IF EXISTS lead_owner_membership_check ON leads;
CREATE CONSTRAINT TRIGGER lead_owner_membership_check
  AFTER UPDATE OF owner_id ON leads DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.owner_id IS DISTINCT FROM NEW.owner_id)
  EXECUTE FUNCTION check_list_membership_owner();

DROP TRIGGER IF EXISTS list_owner_membership_check ON lists;
CREATE CONSTRAINT TRIGGER list_owner_membership_check
  AFTER UPDATE OF owner_id ON lists DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.owner_id IS DISTINCT FROM NEW.owner_id)
  EXECUTE FUNCTION check_list_membership_owner();

ALTER TABLE csv_imports ADD COLUMN IF NOT EXISTS owner_id uuid;
ALTER TABLE csv_imports DROP CONSTRAINT IF EXISTS csv_imports_owner_id_fkey;
ALTER TABLE csv_imports ADD CONSTRAINT csv_imports_owner_id_fkey
  FOREIGN KEY (workspace_id, owner_id) REFERENCES users(workspace_id, id) ON DELETE CASCADE;

CREATE OR REPLACE FUNCTION lock_list_membership_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM lists WHERE id = NEW.list_id FOR SHARE;
  PERFORM id FROM leads WHERE id = NEW.lead_id FOR SHARE;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lock_list_membership_owner_before_write ON list_leads;
CREATE TRIGGER lock_list_membership_owner_before_write BEFORE INSERT OR UPDATE ON list_leads
FOR EACH ROW EXECUTE FUNCTION lock_list_membership_owner();
