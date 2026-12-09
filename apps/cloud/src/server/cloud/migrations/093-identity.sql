ALTER TABLE users ADD COLUMN authentication_epoch bigint NOT NULL DEFAULT nextval('cloud_authentication_generation');
ALTER TABLE organizations
  ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  ADD COLUMN brand jsonb NOT NULL DEFAULT '{"color":"#7bc8ef","gradient":null,"mark":"machdoch","icon":"command","initials":"","shape":"rounded","tintedSidebar":false,"signIn":false}'::jsonb CHECK (jsonb_typeof(brand) = 'object'),
  ADD COLUMN logo_dark text CHECK (length(logo_dark) <= 60000),
  ADD COLUMN logo_light text CHECK (length(logo_light) <= 60000),
  ADD COLUMN pulse_instructions text CHECK (length(pulse_instructions) BETWEEN 1 AND 20000),
  ADD CHECK (length(name) BETWEEN 1 AND 120);
ALTER TABLE organization_members
  ADD COLUMN active boolean NOT NULL DEFAULT true,
  ADD COLUMN revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  ADD COLUMN authentication_epoch bigint NOT NULL DEFAULT nextval('cloud_authentication_generation');

INSERT INTO users (id, email, display_name, status, created_at, updated_at, authentication_epoch)
  SELECT id, email, name, CASE WHEN disabled THEN 'disabled' ELSE 'active' END, created_at, created_at, authentication_epoch
  FROM cloud_users;
INSERT INTO organizations (id, name, slug, revision, brand, logo_dark, logo_light, pulse_instructions)
  SELECT id, name, id::text, revision, brand, logo_dark, logo_light, pulse_instructions FROM cloud_organizations;
INSERT INTO organization_members (organization_id, user_id, role, active, revision, authentication_epoch)
  SELECT organization_id, user_id, role, active, revision, authentication_epoch FROM cloud_memberships;

DROP FUNCTION cloud_session_authorized, cloud_session_active, cloud_session_valid, cloud_session_restorable,
  cloud_invitation_pending, cloud_login_authority_valid, cloud_email_signin_valid CASCADE;
DROP TABLE cloud_sessions, cloud_magic_confirmations, cloud_magic_links, cloud_sso_flows, cloud_invitation_confirmations,
  cloud_invitations, cloud_sso_mappings, cloud_signin_policies, cloud_authenticators, cloud_recovery_codes,
  cloud_operator_audit CASCADE;
ALTER TABLE cloud_oauth_grants DROP COLUMN authentication_method, DROP COLUMN policy_epoch, DROP COLUMN provider_id, DROP COLUMN provider_epoch;
DROP TABLE cloud_sso_providers CASCADE;
DROP TRIGGER cloud_email_signin_change ON cloud_email_settings;
DROP FUNCTION cloud_touch_email_signin;
ALTER TABLE cloud_email_settings DROP COLUMN signin_epoch;
DELETE FROM cloud_oauth_requests WHERE client_id = 'machdoch-desktop';
ALTER TABLE cloud_oauth_requests DROP COLUMN client_name;
ALTER TABLE cloud_imports DROP COLUMN user_id;

DO $$
DECLARE reference record;
BEGIN
  FOR reference IN
    SELECT conrelid::regclass AS source, conname, pg_get_constraintdef(oid) AS definition
    FROM pg_constraint
    WHERE contype = 'f'
      AND confrelid IN ('cloud_users'::regclass, 'cloud_memberships'::regclass, 'cloud_organizations'::regclass)
      AND conrelid NOT IN ('cloud_users'::regclass, 'cloud_memberships'::regclass, 'cloud_organizations'::regclass)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', reference.source, reference.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s', reference.source, reference.conname,
      regexp_replace(regexp_replace(regexp_replace(reference.definition,
        'REFERENCES (public\.)?cloud_users\(', 'REFERENCES users('),
        'REFERENCES (public\.)?cloud_memberships\(', 'REFERENCES organization_members('),
        'REFERENCES (public\.)?cloud_organizations\(', 'REFERENCES organizations('));
  END LOOP;
END $$;

ALTER TABLE organization_members ADD FOREIGN KEY (organization_id, role) REFERENCES cloud_roles(organization_id, key);
DROP TABLE cloud_memberships, cloud_users, cloud_organizations;
DROP FUNCTION cloud_touch_user_authentication, cloud_touch_membership_authentication;

CREATE FUNCTION cloud_touch_user_authentication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email OR NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.authentication_epoch = nextval('cloud_authentication_generation');
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cloud_user_authentication_change BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION cloud_touch_user_authentication();
CREATE FUNCTION cloud_touch_password_authentication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE users SET authentication_epoch = nextval('cloud_authentication_generation') WHERE id = COALESCE(NEW.user_id, OLD.user_id);
  RETURN NULL;
END;
$$;
CREATE TRIGGER cloud_password_authentication_change AFTER INSERT OR UPDATE OR DELETE ON auth_passwords FOR EACH ROW EXECUTE FUNCTION cloud_touch_password_authentication();
CREATE FUNCTION cloud_touch_membership_authentication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role OR NEW.active IS DISTINCT FROM OLD.active OR NEW.revision IS DISTINCT FROM OLD.revision THEN
    NEW.authentication_epoch = nextval('cloud_authentication_generation');
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER cloud_membership_authentication_change BEFORE UPDATE ON organization_members FOR EACH ROW EXECUTE FUNCTION cloud_touch_membership_authentication();

CREATE TRIGGER cloud_organization_roles AFTER INSERT ON organizations FOR EACH ROW EXECUTE FUNCTION cloud_seed_organization_roles();
CREATE TRIGGER cloud_organization_project_statuses AFTER INSERT ON organizations FOR EACH ROW EXECUTE FUNCTION cloud_seed_organization_project_statuses();
CREATE TRIGGER cloud_organizations_loop_sources AFTER INSERT ON organizations FOR EACH ROW EXECUTE FUNCTION cloud_loop_default_sources();

CREATE OR REPLACE FUNCTION cloud_member_can(organization uuid, member uuid, permission text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM organization_members m JOIN cloud_roles r ON r.organization_id = m.organization_id AND r.key = m.role
    WHERE m.organization_id = organization AND m.user_id = member AND m.active
      AND (r.key = 'owner' OR permission = ANY(r.permissions))
  );
$$;

CREATE OR REPLACE FUNCTION cloud_team_visible(organization uuid, team uuid, visibility text, member uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM cloud_team_memberships tm
    WHERE tm.organization_id = organization AND tm.team_id = team AND tm.user_id = member
  ) OR EXISTS (
    SELECT 1 FROM organization_members m JOIN cloud_roles r ON r.organization_id = m.organization_id AND r.key = m.role
    WHERE m.organization_id = organization AND m.user_id = member AND r.scope = 'organization'
      AND (visibility = 'organization' OR r.key = 'owner' OR 'teams.view_all' = ANY(r.permissions))
  );
$$;

DO $$
BEGIN
  IF to_regclass('remote.enrollment_grants') IS NOT NULL THEN
    EXECUTE 'UPDATE remote.enrollment_grants SET used_at = COALESCE(used_at, 0) WHERE challenge IS NOT NULL';
    ALTER TABLE remote.enrollment_grants DROP COLUMN IF EXISTS challenge, DROP COLUMN IF EXISTS owner_user_id;
  END IF;
END $$;
