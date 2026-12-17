ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS smtp_retry_count integer NOT NULL DEFAULT 0;
