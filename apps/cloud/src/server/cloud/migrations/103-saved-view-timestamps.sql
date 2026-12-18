ALTER TABLE cloud_saved_views
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE TRIGGER cloud_saved_views_updated_at BEFORE UPDATE ON cloud_saved_views FOR EACH ROW
  EXECUTE FUNCTION cloud_touch_updated_at();
