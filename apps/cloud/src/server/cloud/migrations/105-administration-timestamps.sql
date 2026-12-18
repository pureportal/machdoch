ALTER TABLE organizations ADD COLUMN updated_at timestamptz;
UPDATE organizations SET updated_at = created_at;
ALTER TABLE organizations
  ALTER COLUMN updated_at SET DEFAULT clock_timestamp(),
  ALTER COLUMN updated_at SET NOT NULL;
CREATE TRIGGER cloud_organizations_updated_at BEFORE UPDATE ON organizations FOR EACH ROW
  WHEN (OLD.revision IS DISTINCT FROM NEW.revision) EXECUTE FUNCTION cloud_touch_updated_at();

ALTER TABLE organization_members ADD COLUMN updated_at timestamptz;
UPDATE organization_members SET updated_at = created_at;
ALTER TABLE organization_members
  ALTER COLUMN updated_at SET DEFAULT clock_timestamp(),
  ALTER COLUMN updated_at SET NOT NULL;
CREATE TRIGGER cloud_organization_members_updated_at BEFORE UPDATE ON organization_members FOR EACH ROW
  WHEN (OLD.revision IS DISTINCT FROM NEW.revision) EXECUTE FUNCTION cloud_touch_updated_at();
