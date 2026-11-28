ALTER TABLE cloud_loop_revisions ADD COLUMN reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 1000);
ALTER TABLE cloud_loop_revisions ADD COLUMN expected_effect text NOT NULL DEFAULT '' CHECK (length(expected_effect) <= 1000);
CREATE INDEX cloud_automation_runs_loop_revision ON cloud_automation_runs(organization_id,automation_id,loop_revision) WHERE NOT dry_run;
CREATE INDEX cloud_notifications_loop_attention ON cloud_notifications(organization_id,automation_run_id) WHERE kind IN ('loop_input','loop_approval');
