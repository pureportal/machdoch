CREATE TABLE cloud_loop_lessons (
  organization_id uuid NOT NULL,
  id uuid NOT NULL,
  loop_id uuid NOT NULL,
  title_key text NOT NULL CHECK (length(title_key) BETWEEN 1 AND 200),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  retired_at timestamptz,
  retired_reason text NOT NULL DEFAULT '' CHECK (length(retired_reason) <= 1000),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,id),
  UNIQUE (organization_id,loop_id,title_key),
  FOREIGN KEY (organization_id,loop_id) REFERENCES cloud_loops(organization_id,id) ON DELETE CASCADE
);
CREATE TABLE cloud_loop_lesson_versions (
  organization_id uuid NOT NULL,
  lesson_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  content text NOT NULL CHECK (length(content) BETWEEN 1 AND 2000),
  reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 1000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (organization_id,lesson_id,version),
  FOREIGN KEY (organization_id,lesson_id) REFERENCES cloud_loop_lessons(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,created_by) REFERENCES cloud_memberships(organization_id,user_id)
);
CREATE TABLE cloud_loop_lesson_uses (
  organization_id uuid NOT NULL,
  lesson_id uuid NOT NULL,
  version integer NOT NULL,
  automation_run_id uuid NOT NULL,
  PRIMARY KEY (organization_id,lesson_id,automation_run_id),
  FOREIGN KEY (organization_id,lesson_id,version) REFERENCES cloud_loop_lesson_versions(organization_id,lesson_id,version) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,automation_run_id) REFERENCES cloud_automation_runs(organization_id,id) ON DELETE CASCADE
);
