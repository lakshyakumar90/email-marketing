CREATE INDEX IF NOT EXISTS campaign_recipients_lead_sent_idx
  ON campaign_recipients (lead_id, sent_at DESC, id DESC) WHERE sent_at IS NOT NULL;
