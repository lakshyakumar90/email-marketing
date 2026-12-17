ALTER TABLE qualified_leads ADD COLUMN IF NOT EXISTS previous_status text;
ALTER TABLE qualified_leads ADD COLUMN IF NOT EXISTS reversed_at timestamptz;

CREATE TABLE IF NOT EXISTS qualification_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  qualification_id uuid NOT NULL REFERENCES qualified_leads(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('qualified', 'reversed')),
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS qualification_history_record_idx ON qualification_history(qualification_id, occurred_at);

INSERT INTO qualification_history (qualification_id, actor_id, action, occurred_at)
SELECT q.id, q.qualified_by, 'qualified', q.qualified_at
FROM qualified_leads q
WHERE NOT EXISTS (
  SELECT 1 FROM qualification_history h WHERE h.qualification_id = q.id
);
