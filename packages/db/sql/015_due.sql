CREATE INDEX IF NOT EXISTS campaign_queued_due_idx
  ON campaign_recipients (campaign_id, (greatest(coalesce(scheduled_send_at, created_at), next_attempt_at)), id)
  WHERE status = 'queued';
