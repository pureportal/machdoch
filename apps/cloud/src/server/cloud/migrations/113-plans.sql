CREATE TABLE cloud_licence (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id=1),
  holder_id text NOT NULL,
  credential bytea NOT NULL,
  token text
);

CREATE TABLE cloud_plan (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id=1),
  plan text NOT NULL,
  entitlements text[] NOT NULL,
  limits jsonb NOT NULL,
  valid_until timestamptz NOT NULL
);
