CREATE TABLE cloud_execution_profile_revisions (
  organization_id uuid NOT NULL,
  profile_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  definition jsonb NOT NULL,
  reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 1000),
  expected_effect text NOT NULL DEFAULT '' CHECK (length(expected_effect) <= 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,profile_id,revision),
  FOREIGN KEY (organization_id,profile_id) REFERENCES cloud_execution_profiles(organization_id,id) ON DELETE CASCADE
);
INSERT INTO cloud_execution_profile_revisions (organization_id,profile_id,revision,definition)
SELECT organization_id,id,revision,definition FROM cloud_execution_profiles;

CREATE FUNCTION cloud_execution_profile_record_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO cloud_execution_profile_revisions(organization_id,profile_id,revision,definition)
  VALUES (NEW.organization_id, NEW.id, NEW.revision, NEW.definition)
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER cloud_execution_profiles_revision_created AFTER INSERT ON cloud_execution_profiles FOR EACH ROW EXECUTE FUNCTION cloud_execution_profile_record_revision();
CREATE TRIGGER cloud_execution_profiles_revision_changed AFTER UPDATE ON cloud_execution_profiles FOR EACH ROW WHEN (OLD.revision <> NEW.revision) EXECUTE FUNCTION cloud_execution_profile_record_revision();

ALTER TABLE cloud_runs ADD COLUMN profile_revision integer;
CREATE FUNCTION cloud_run_profile_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.profile_revision := (SELECT p.revision FROM cloud_execution_profiles p WHERE p.organization_id = NEW.organization_id AND p.id = NEW.profile_id);
  RETURN NEW;
END $$;
CREATE TRIGGER cloud_runs_profile_revision BEFORE INSERT ON cloud_runs FOR EACH ROW EXECUTE FUNCTION cloud_run_profile_revision();
CREATE INDEX cloud_runs_profile_revision ON cloud_runs(organization_id,profile_id,profile_revision);
