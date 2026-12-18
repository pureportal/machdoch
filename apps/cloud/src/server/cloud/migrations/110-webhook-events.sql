CREATE TABLE cloud_webhook_events (
  sequence bigserial PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  type text NOT NULL,
  subject_type text NOT NULL,
  subject_id uuid NOT NULL,
  title text NOT NULL,
  data jsonb NOT NULL,
  team_id uuid,
  permission text,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
