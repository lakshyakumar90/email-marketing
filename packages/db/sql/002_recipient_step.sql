ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS current_step_order integer NOT NULL DEFAULT 1;
ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS variant_assigned text NOT NULL DEFAULT 'A';
ALTER TABLE campaign_recipients ADD COLUMN IF NOT EXISTS error_message text;
