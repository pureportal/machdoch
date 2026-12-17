CREATE FUNCTION cloud_touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

ALTER TABLE cloud_teams
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE TRIGGER cloud_teams_updated_at BEFORE UPDATE ON cloud_teams FOR EACH ROW
  WHEN (OLD.revision IS DISTINCT FROM NEW.revision) EXECUTE FUNCTION cloud_touch_updated_at();

ALTER TABLE cloud_projects
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE TRIGGER cloud_projects_updated_at BEFORE UPDATE ON cloud_projects FOR EACH ROW
  WHEN (OLD.revision IS DISTINCT FROM NEW.revision) EXECUTE FUNCTION cloud_touch_updated_at();

ALTER TABLE cloud_cycles
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE TRIGGER cloud_cycles_updated_at BEFORE UPDATE ON cloud_cycles FOR EACH ROW
  WHEN (OLD.revision IS DISTINCT FROM NEW.revision) EXECUTE FUNCTION cloud_touch_updated_at();

ALTER TABLE cloud_initiatives
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE TRIGGER cloud_initiatives_updated_at BEFORE UPDATE ON cloud_initiatives FOR EACH ROW
  WHEN (OLD.revision IS DISTINCT FROM NEW.revision) EXECUTE FUNCTION cloud_touch_updated_at();

ALTER TABLE cloud_project_milestones
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE TRIGGER cloud_project_milestones_updated_at BEFORE UPDATE ON cloud_project_milestones FOR EACH ROW
  WHEN (OLD.revision IS DISTINCT FROM NEW.revision) EXECUTE FUNCTION cloud_touch_updated_at();

ALTER TABLE cloud_roles
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE TRIGGER cloud_roles_updated_at BEFORE UPDATE ON cloud_roles FOR EACH ROW
  WHEN (OLD.revision IS DISTINCT FROM NEW.revision) EXECUTE FUNCTION cloud_touch_updated_at();

ALTER TABLE cloud_poker_rounds
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE TRIGGER cloud_poker_rounds_updated_at BEFORE UPDATE ON cloud_poker_rounds FOR EACH ROW
  WHEN (OLD.revision IS DISTINCT FROM NEW.revision) EXECUTE FUNCTION cloud_touch_updated_at();
