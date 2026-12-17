ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS last_submission_at timestamptz;
ALTER TABLE campaigns ALTER COLUMN min_delay_seconds SET DEFAULT 5;
