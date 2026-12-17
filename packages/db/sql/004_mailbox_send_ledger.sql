CREATE TABLE IF NOT EXISTS mailbox_send_ledger (
  outbound_id text PRIMARY KEY,
  sender_id uuid NOT NULL,
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  accepted_at timestamptz,
  outcome text NOT NULL DEFAULT 'submitting' CHECK (outcome IN ('submitting', 'accepted', 'uncertain'))
);

CREATE INDEX IF NOT EXISTS mailbox_send_ledger_window_idx
  ON mailbox_send_ledger (sender_id, (coalesce(accepted_at, reserved_at)));

INSERT INTO mailbox_send_ledger (outbound_id, sender_id, reserved_at, accepted_at, outcome)
SELECT 'campaign-' || id, sender_id, sent_at, sent_at, 'accepted'
FROM campaign_recipients
WHERE sender_id IS NOT NULL AND sent_at > now() - interval '24 hours'
ON CONFLICT DO NOTHING;

ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz;
ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS wait_reason text;
