BEGIN;
ALTER TABLE campaigns ALTER COLUMN template_id DROP NOT NULL;
CREATE TABLE IF NOT EXISTS campaign_messages (
 campaign_id uuid REFERENCES campaigns(id) ON DELETE CASCADE,
 email text NOT NULL, subject text NOT NULL, body text NOT NULL,
 PRIMARY KEY(campaign_id,email)
);
ALTER TABLE replies ADD COLUMN IF NOT EXISTS sync_key text;
CREATE UNIQUE INDEX IF NOT EXISTS replies_sync_key ON replies(sync_key);
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS follow_parent uuid REFERENCES campaigns(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS one_followup ON campaigns(follow_parent);
ALTER TABLE campaign_messages ADD COLUMN IF NOT EXISTS follow_body text;
ALTER TABLE campaign_messages ADD COLUMN IF NOT EXISTS follow_days integer;
ALTER TABLE campaign_messages ADD COLUMN IF NOT EXISTS opened_only boolean DEFAULT false;
COMMIT;
