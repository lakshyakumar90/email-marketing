BEGIN;

-- 1. Canonical email identity table
CREATE TABLE IF NOT EXISTS contact_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_email text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE leads ADD COLUMN IF NOT EXISTS identity_id uuid REFERENCES contact_identities(id) ON DELETE RESTRICT;

-- Normalize existing leads emails and backfill contact_identities
UPDATE leads
SET email = trim(lower(email))
WHERE email <> trim(lower(email));

INSERT INTO contact_identities (canonical_email)
SELECT DISTINCT trim(lower(email))
FROM leads
WHERE email IS NOT NULL
ON CONFLICT (canonical_email) DO NOTHING;

UPDATE leads l
SET identity_id = ci.id
FROM contact_identities ci
WHERE l.identity_id IS NULL
  AND ci.canonical_email = trim(lower(l.email));

ALTER TABLE leads ALTER COLUMN identity_id SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS leads_workspace_identity_uniq
  ON leads(workspace_id, identity_id);
CREATE INDEX IF NOT EXISTS leads_identity_idx
  ON leads(identity_id);

-- 2. Client routing & qualified leads handoff columns
CREATE TABLE IF NOT EXISTS workspace_client_routes (
  workspace_id uuid PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  client_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  handoff_email text,
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE qualified_leads ADD COLUMN IF NOT EXISTS routed_to_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE qualified_leads ADD COLUMN IF NOT EXISTS routed_to_email text;
ALTER TABLE qualified_leads ADD COLUMN IF NOT EXISTS handoff_status text NOT NULL DEFAULT 'held_missing_route';
ALTER TABLE qualified_leads ADD COLUMN IF NOT EXISTS notification_status text NOT NULL DEFAULT 'pending';
ALTER TABLE qualified_leads ADD COLUMN IF NOT EXISTS notified_at timestamptz;
ALTER TABLE qualified_leads ADD COLUMN IF NOT EXISTS unsent_cancelled_count integer NOT NULL DEFAULT 0;
ALTER TABLE qualified_leads ADD COLUMN IF NOT EXISTS prior_sent_count integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS qualified_leads_routed_user_idx
  ON qualified_leads(workspace_id, routed_to_user_id, id)
  WHERE reversed_at IS NULL;

ALTER TABLE qualification_history ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 3. Live audiences & durable enrollment events
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS audience_mode text NOT NULL DEFAULT 'snapshot';
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS last_enrolled_event_seq bigint NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS contact_enrollment_events (
  seq bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  owner_id uuid,
  event_type text NOT NULL DEFAULT 'upsert',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS contact_enrollment_events_ws_seq_idx
  ON contact_enrollment_events(workspace_id, seq);

-- 4. Physical mailbox identity, cooldowns, and fair rotation
ALTER TABLE sender_accounts ADD COLUMN IF NOT EXISTS physical_mailbox_key text;
ALTER TABLE sender_accounts ADD COLUMN IF NOT EXISTS cooldown_until timestamptz;
ALTER TABLE sender_accounts ADD COLUMN IF NOT EXISTS last_used_at timestamptz;

UPDATE sender_accounts
SET physical_mailbox_key = trim(lower(from_email))
WHERE physical_mailbox_key IS NULL;

CREATE INDEX IF NOT EXISTS sender_accounts_physical_key_idx
  ON sender_accounts(workspace_id, physical_mailbox_key);

CREATE INDEX IF NOT EXISTS mailbox_send_ledger_sender_window_idx
  ON mailbox_send_ledger(sender_id, coalesce(accepted_at, reserved_at) DESC);

COMMIT;
