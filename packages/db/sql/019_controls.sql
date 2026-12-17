BEGIN;
ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS follow_stopped boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS cleanup_history(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), workspace_id uuid NOT NULL, actor_id uuid NOT NULL,
 kind text NOT NULL, cutoff timestamptz NOT NULL, removed integer NOT NULL, created_at timestamptz DEFAULT now()
);
COMMIT;