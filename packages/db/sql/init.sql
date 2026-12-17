-- MailForge PostgreSQL 16 Schema + Monthly Declarative Partitioning for tracking_events
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'owner',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  first_name TEXT,
  last_name TEXT,
  company TEXT,
  website TEXT,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, email)
);

CREATE INDEX IF NOT EXISTS leads_workspace_id_idx ON leads (workspace_id, id);
CREATE INDEX IF NOT EXISTS leads_status_idx ON leads (workspace_id, status);
CREATE INDEX IF NOT EXISTS leads_custom_fields_gin_idx ON leads USING GIN (custom_fields);

CREATE TABLE IF NOT EXISTS lists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS list_leads (
  list_id UUID NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (list_id, lead_id)
);

CREATE TABLE IF NOT EXISTS warmup_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_shared BOOLEAN NOT NULL DEFAULT FALSE,
  start_daily_cap INT NOT NULL DEFAULT 5,
  daily_increment INT NOT NULL DEFAULT 5,
  max_daily_cap INT NOT NULL DEFAULT 50,
  custom_schedule JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sender_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  from_name TEXT NOT NULL,
  from_email TEXT NOT NULL,
  reply_to_email TEXT,
  tracking_domain TEXT,
  encrypted_credentials TEXT NOT NULL,
  daily_limit INT NOT NULL DEFAULT 50,
  warmup_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  warmup_plan_id UUID REFERENCES warmup_plans(id) ON DELETE SET NULL,
  warmup_day INT NOT NULL DEFAULT 1,
  health_score INT NOT NULL DEFAULT 100,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, from_email)
);

CREATE TABLE IF NOT EXISTS templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  subject TEXT NOT NULL,
  editor_mode TEXT NOT NULL DEFAULT 'visual',
  html_content TEXT NOT NULL,
  text_content TEXT,
  design_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  template_id UUID NOT NULL REFERENCES templates(id) ON DELETE RESTRICT,
  target_all_leads BOOLEAN NOT NULL DEFAULT FALSE,
  list_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  sender_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft',
  track_opens BOOLEAN NOT NULL DEFAULT TRUE,
  track_clicks BOOLEAN NOT NULL DEFAULT TRUE,
  enable_honeypot BOOLEAN NOT NULL DEFAULT TRUE,
  min_delay_seconds INT NOT NULL DEFAULT 30,
  total_recipients INT NOT NULL DEFAULT 0,
  sent_count INT NOT NULL DEFAULT 0,
  human_open_count INT NOT NULL DEFAULT 0,
  bot_open_count INT NOT NULL DEFAULT 0,
  human_click_count INT NOT NULL DEFAULT 0,
  bot_click_count INT NOT NULL DEFAULT 0,
  reply_count INT NOT NULL DEFAULT 0,
  bounce_count INT NOT NULL DEFAULT 0,
  scheduled_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS campaign_recipients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  sender_id UUID REFERENCES sender_accounts(id) ON DELETE SET NULL,
  message_id_header TEXT,
  provider_message_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued',
  honeypot_triggered BOOLEAN NOT NULL DEFAULT FALSE,
  error_message TEXT,
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (campaign_id, lead_id)
);

CREATE INDEX IF NOT EXISTS campaign_recipients_message_id_idx ON campaign_recipients (message_id_header);
CREATE INDEX IF NOT EXISTS campaign_recipients_lead_sent_idx
  ON campaign_recipients (lead_id, sent_at DESC, id DESC) WHERE sent_at IS NOT NULL;

-- Monthly partitioned high-volume tracking_events table (1M+ sends = 3M-5M+ events/mo)
CREATE TABLE IF NOT EXISTS tracking_events (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL,
  campaign_id UUID NOT NULL,
  recipient_id UUID NOT NULL,
  event_type TEXT NOT NULL,
  classification TEXT NOT NULL DEFAULT 'human',
  bot_reason TEXT,
  target_url TEXT,
  user_agent TEXT,
  ip_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (id, created_at)
) PARTITION BY RANGE (created_at);

CREATE TABLE IF NOT EXISTS tracking_events_default PARTITION OF tracking_events DEFAULT;
CREATE INDEX IF NOT EXISTS tracking_events_campaign_type_idx ON tracking_events (campaign_id, event_type, classification);
CREATE INDEX IF NOT EXISTS tracking_events_recipient_idx ON tracking_events (recipient_id);

CREATE TABLE IF NOT EXISTS replies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  campaign_id UUID REFERENCES campaigns(id) ON DELETE SET NULL,
  template_id UUID REFERENCES templates(id) ON DELETE SET NULL,
  recipient_id UUID REFERENCES campaign_recipients(id) ON DELETE SET NULL,
  lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
  sender_id UUID REFERENCES sender_accounts(id) ON DELETE SET NULL,
  from_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  body_html TEXT,
  in_reply_to TEXT,
  provider_thread_id TEXT,
  category TEXT NOT NULL DEFAULT 'uncategorized',
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS replies_unibox_filter_idx ON replies (workspace_id, campaign_id, template_id, received_at DESC);

CREATE TABLE IF NOT EXISTS suppression_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  pattern TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'manual',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, pattern)
);

CREATE INDEX IF NOT EXISTS suppression_workspace_idx ON suppression_entries (workspace_id);
