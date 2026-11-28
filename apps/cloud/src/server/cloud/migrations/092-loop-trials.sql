CREATE TABLE cloud_loop_trials (
  organization_id uuid NOT NULL,
  id uuid NOT NULL,
  loop_id uuid NOT NULL,
  base_revision integer NOT NULL CHECK (base_revision > 0),
  candidate jsonb NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 1000),
  expected_effect text NOT NULL DEFAULT '' CHECK (length(expected_effect) <= 1000),
  changes text[] NOT NULL CHECK (cardinality(changes) > 0),
  state text NOT NULL DEFAULT 'running' CHECK (state IN ('running','published','discarded')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  decided_by uuid,
  decided_at timestamptz,
  published_revision integer,
  PRIMARY KEY (organization_id,id),
  FOREIGN KEY (organization_id,loop_id) REFERENCES cloud_loops(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,created_by) REFERENCES cloud_memberships(organization_id,user_id),
  FOREIGN KEY (organization_id,decided_by) REFERENCES cloud_memberships(organization_id,user_id),
  CHECK ((state='running') = (decided_at IS NULL)),
  CHECK ((state='published') = (published_revision IS NOT NULL))
);
CREATE UNIQUE INDEX cloud_loop_trials_open ON cloud_loop_trials(organization_id,loop_id) WHERE state='running';
CREATE INDEX cloud_loop_trials_recent ON cloud_loop_trials(organization_id,loop_id,created_at DESC);
ALTER TABLE cloud_automation_runs ADD COLUMN trial_id uuid;
ALTER TABLE cloud_automation_runs ADD FOREIGN KEY (organization_id,trial_id) REFERENCES cloud_loop_trials(organization_id,id) ON DELETE CASCADE;
ALTER TABLE cloud_automation_runs ADD CHECK (trial_id IS NULL OR dry_run);
CREATE INDEX cloud_automation_runs_trial ON cloud_automation_runs(organization_id,trial_id) WHERE trial_id IS NOT NULL;
ALTER TABLE cloud_runs ADD COLUMN trial_run_id uuid;
ALTER TABLE cloud_runs ADD CHECK (trial_run_id IS NULL OR issue_id IS NULL);
CREATE INDEX cloud_runs_trial ON cloud_runs(organization_id,trial_run_id) WHERE trial_run_id IS NOT NULL;
