CREATE TABLE IF NOT EXISTS qualified_leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE RESTRICT,
  reply_id uuid REFERENCES replies(id) ON DELETE SET NULL,
  campaign_id uuid REFERENCES campaigns(id) ON DELETE SET NULL,
  qualified_by uuid REFERENCES users(id) ON DELETE SET NULL,
  qualified_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(workspace_id, lead_id)
);

CREATE INDEX IF NOT EXISTS qualified_leads_workspace_id_idx ON qualified_leads(workspace_id, id);
