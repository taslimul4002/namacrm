-- PostgreSQL-backed authentication and account onboarding.
-- Apply as wacrm_migrator (or a database administrator), never as a runtime role.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wacrm_auth') THEN
    CREATE ROLE wacrm_auth LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
      NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA app TO wacrm_auth;
GRANT USAGE ON TYPE app.account_role TO wacrm_auth;

ALTER TABLE app.users
  ADD COLUMN IF NOT EXISTS image_url TEXT;

CREATE TABLE IF NOT EXISTS app.auth_sessions (
  id UUID PRIMARY KEY,
  "expiresAt" TIMESTAMPTZ NOT NULL,
  token TEXT NOT NULL UNIQUE,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "userId" UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS auth_sessions_user_id_idx
  ON app.auth_sessions ("userId");

CREATE TABLE IF NOT EXISTS app.auth_accounts (
  id UUID PRIMARY KEY,
  "accountId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "userId" UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  "accessToken" TEXT,
  "refreshToken" TEXT,
  "idToken" TEXT,
  "accessTokenExpiresAt" TIMESTAMPTZ,
  "refreshTokenExpiresAt" TIMESTAMPTZ,
  scope TEXT,
  password TEXT,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_accounts_user_id_idx
  ON app.auth_accounts ("userId");
CREATE UNIQUE INDEX IF NOT EXISTS auth_accounts_provider_account_idx
  ON app.auth_accounts ("providerId", "accountId");

CREATE TABLE IF NOT EXISTS app.auth_verifications (
  id UUID PRIMARY KEY,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_verifications_identifier_idx
  ON app.auth_verifications (identifier);

CREATE TABLE IF NOT EXISTS app.account_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  role app.account_role NOT NULL CHECK (role <> 'owner'),
  label TEXT,
  created_by_user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_by_user_id UUID REFERENCES app.users(id) ON DELETE SET NULL,
  CONSTRAINT account_invitations_email_not_blank CHECK (length(btrim(email)) > 0),
  CONSTRAINT account_invitations_expiry_after_create CHECK (expires_at > created_at),
  CONSTRAINT account_invitations_acceptance_consistent CHECK (
    (accepted_at IS NULL AND accepted_by_user_id IS NULL)
    OR (accepted_at IS NOT NULL AND accepted_by_user_id IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS account_invitations_pending_account_idx
  ON app.account_invitations (account_id, created_at DESC)
  WHERE accepted_at IS NULL;

CREATE TABLE IF NOT EXISTS app.owner_bootstrap_state (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  email TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'complete')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS account_memberships_user_id_unique
  ON app.account_memberships (user_id);

ALTER TABLE app.auth_sessions OWNER TO wacrm_migrator;
ALTER TABLE app.auth_accounts OWNER TO wacrm_migrator;
ALTER TABLE app.auth_verifications OWNER TO wacrm_migrator;
ALTER TABLE app.account_invitations OWNER TO wacrm_migrator;
ALTER TABLE app.owner_bootstrap_state OWNER TO wacrm_migrator;

ALTER TABLE app.users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS users_auth_service ON app.users;
CREATE POLICY users_auth_service ON app.users
  FOR ALL TO wacrm_auth
  USING (true)
  WITH CHECK (true);

ALTER TABLE app.auth_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS auth_sessions_service ON app.auth_sessions;
CREATE POLICY auth_sessions_service ON app.auth_sessions
  FOR ALL TO wacrm_auth USING (true) WITH CHECK (true);
ALTER TABLE app.auth_accounts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS auth_accounts_service ON app.auth_accounts;
CREATE POLICY auth_accounts_service ON app.auth_accounts
  FOR ALL TO wacrm_auth USING (true) WITH CHECK (true);
ALTER TABLE app.auth_verifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS auth_verifications_service ON app.auth_verifications;
CREATE POLICY auth_verifications_service ON app.auth_verifications
  FOR ALL TO wacrm_auth USING (true) WITH CHECK (true);
ALTER TABLE app.account_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.owner_bootstrap_state ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON app.auth_sessions, app.auth_accounts, app.auth_verifications,
  app.account_invitations, app.owner_bootstrap_state FROM PUBLIC, wacrm_app,
  wacrm_worker;
GRANT SELECT, INSERT, UPDATE ON app.users TO wacrm_auth;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.auth_sessions, app.auth_accounts,
  app.auth_verifications TO wacrm_auth;

CREATE OR REPLACE FUNCTION app.auth_account_context(p_user_id UUID)
RETURNS TABLE (account_id UUID, account_name TEXT, account_role app.account_role)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
  SELECT a.id, a.name, m.role
  FROM app.account_memberships AS m
  JOIN app.accounts AS a ON a.id = m.account_id
  WHERE m.user_id = p_user_id
$$;

CREATE OR REPLACE FUNCTION app.list_account_invitations(p_user_id UUID)
RETURNS TABLE (
  id UUID,
  email TEXT,
  role app.account_role,
  label TEXT,
  created_by_user_id UUID,
  created_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
DECLARE
  v_account_id UUID;
  v_role app.account_role;
BEGIN
  SELECT m.account_id, m.role INTO v_account_id, v_role
  FROM app.account_memberships AS m
  WHERE m.user_id = p_user_id;
  IF NOT FOUND OR v_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'listing invitations requires an account admin'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT i.id, i.email, i.role, i.label, i.created_by_user_id,
    i.created_at, i.expires_at
  FROM app.account_invitations AS i
  WHERE i.account_id = v_account_id
    AND i.accepted_at IS NULL
    AND i.expires_at > now()
  ORDER BY i.created_at DESC;
END
$$;

CREATE OR REPLACE FUNCTION app.list_account_members(p_user_id UUID)
RETURNS TABLE (
  user_id UUID,
  full_name TEXT,
  email TEXT,
  avatar_url TEXT,
  account_role app.account_role,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
DECLARE
  v_account_id UUID;
BEGIN
  SELECT m.account_id INTO v_account_id
  FROM app.account_memberships AS m
  WHERE m.user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'account membership not found'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT u.id, u.name, u.email, u.image_url, m.role, m.created_at
  FROM app.account_memberships AS m
  JOIN app.users AS u ON u.id = m.user_id
  WHERE m.account_id = v_account_id
  ORDER BY m.created_at, u.id;
END
$$;

CREATE OR REPLACE FUNCTION app.begin_owner_bootstrap(p_email TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM app.owner_bootstrap_state)
     OR EXISTS (SELECT 1 FROM app.users)
     OR EXISTS (SELECT 1 FROM app.accounts)
  THEN
    RAISE EXCEPTION 'owner bootstrap has already started or the database is not empty'
      USING ERRCODE = '55000';
  END IF;

  INSERT INTO app.owner_bootstrap_state (id, email, status)
  VALUES (1, lower(btrim(p_email)), 'in_progress');
END
$$;

CREATE OR REPLACE FUNCTION app.complete_owner_bootstrap(
  p_user_id UUID,
  p_account_name TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
DECLARE
  v_email TEXT;
  v_account_id UUID;
BEGIN
  SELECT email INTO v_email
  FROM app.owner_bootstrap_state
  WHERE id = 1 AND status = 'in_progress'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'owner bootstrap is not in progress'
      USING ERRCODE = '55000';
  END IF;
  IF (SELECT count(*) FROM app.users) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM app.users
       WHERE id = p_user_id AND lower(email) = v_email
     )
     OR EXISTS (SELECT 1 FROM app.accounts)
  THEN
    RAISE EXCEPTION 'owner bootstrap state is inconsistent; manual review required'
      USING ERRCODE = '55000';
  END IF;
  IF length(btrim(p_account_name)) = 0 THEN
    RAISE EXCEPTION 'account name must not be blank'
      USING ERRCODE = '22023';
  END IF;

  UPDATE app.users SET email_verified = true, updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO app.accounts (name, owner_user_id)
  VALUES (btrim(p_account_name), p_user_id)
  RETURNING id INTO v_account_id;

  INSERT INTO app.account_memberships (account_id, user_id, role)
  VALUES (v_account_id, p_user_id, 'owner');

  UPDATE app.owner_bootstrap_state
  SET status = 'complete', completed_at = now()
  WHERE id = 1;

  RETURN v_account_id;
END
$$;

CREATE OR REPLACE FUNCTION app.create_account_invitation(
  p_user_id UUID,
  p_email TEXT,
  p_token_hash TEXT,
  p_role app.account_role,
  p_label TEXT,
  p_expires_at TIMESTAMPTZ
)
RETURNS TABLE (id UUID, role app.account_role, label TEXT, expires_at TIMESTAMPTZ, created_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
DECLARE
  v_account_id UUID;
  v_caller_role app.account_role;
BEGIN
  SELECT m.account_id, m.role INTO v_account_id, v_caller_role
  FROM app.account_memberships AS m
  WHERE m.user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'inviting users requires an account admin'
      USING ERRCODE = '42501';
  END IF;
  IF p_role = 'owner' THEN
    RAISE EXCEPTION 'owner cannot be assigned by invitation'
      USING ERRCODE = '22023';
  END IF;
  IF length(btrim(p_email)) = 0 OR p_expires_at <= now() THEN
    RAISE EXCEPTION 'invalid invitation email or expiration'
      USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM app.users AS u
    JOIN app.account_memberships AS m ON m.user_id = u.id
    WHERE lower(u.email) = lower(btrim(p_email))
  ) THEN
    RAISE EXCEPTION 'email already has an account'
      USING ERRCODE = '23505';
  END IF;

  DELETE FROM app.account_invitations AS i
  WHERE i.account_id = v_account_id
    AND lower(i.email) = lower(btrim(p_email))
    AND i.accepted_at IS NULL;

  RETURN QUERY
  INSERT INTO app.account_invitations (
    account_id, email, token_hash, role, label, created_by_user_id, expires_at
  )
  VALUES (
    v_account_id, lower(btrim(p_email)), p_token_hash, p_role,
    NULLIF(btrim(p_label), ''), p_user_id, p_expires_at
  )
  RETURNING account_invitations.id, account_invitations.role,
    account_invitations.label, account_invitations.expires_at,
    account_invitations.created_at;
END
$$;

CREATE OR REPLACE FUNCTION app.peek_account_invitation(p_token_hash TEXT)
RETURNS TABLE (
  account_name TEXT,
  role app.account_role,
  email TEXT,
  expires_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
  SELECT a.name, i.role, i.email, i.expires_at
  FROM app.account_invitations AS i
  JOIN app.accounts AS a ON a.id = i.account_id
  WHERE i.token_hash = p_token_hash
    AND i.accepted_at IS NULL
    AND i.expires_at > now()
$$;

CREATE OR REPLACE FUNCTION app.reserve_account_invitation(p_token_hash TEXT)
RETURNS TABLE (
  account_name TEXT,
  role app.account_role,
  email TEXT,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
BEGIN
  RETURN QUERY
  SELECT a.name, i.role, i.email, i.expires_at
  FROM app.account_invitations AS i
  JOIN app.accounts AS a ON a.id = i.account_id
  WHERE i.token_hash = p_token_hash
    AND i.accepted_at IS NULL
    AND i.expires_at > now()
  FOR UPDATE OF i;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invitation is invalid or expired'
      USING ERRCODE = '22023';
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION app.redeem_account_invitation(
  p_user_id UUID,
  p_email TEXT,
  p_token_hash TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
DECLARE
  v_invitation app.account_invitations%ROWTYPE;
  v_user_email TEXT;
BEGIN
  SELECT * INTO v_invitation
  FROM app.account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;
  IF NOT FOUND OR v_invitation.accepted_at IS NOT NULL
     OR v_invitation.expires_at <= now()
  THEN
    RAISE EXCEPTION 'invitation is invalid or expired'
      USING ERRCODE = '22023';
  END IF;

  SELECT lower(email) INTO v_user_email
  FROM app.users
  WHERE id = p_user_id
  FOR UPDATE;
  IF NOT FOUND OR v_user_email <> lower(btrim(p_email))
     OR v_user_email <> lower(v_invitation.email)
  THEN
    RAISE EXCEPTION 'invitation must be redeemed by its invited email address'
      USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM app.account_memberships WHERE user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'user already belongs to an account'
      USING ERRCODE = '23505';
  END IF;

  INSERT INTO app.account_memberships (account_id, user_id, role)
  VALUES (v_invitation.account_id, p_user_id, v_invitation.role);
  UPDATE app.users SET email_verified = true, updated_at = now()
  WHERE id = p_user_id;
  UPDATE app.account_invitations
  SET accepted_at = now(), accepted_by_user_id = p_user_id
  WHERE id = v_invitation.id;

  RETURN v_invitation.account_id;
END
$$;

CREATE OR REPLACE FUNCTION app.set_account_member_role(
  p_caller_id UUID,
  p_target_user_id UUID,
  p_new_role app.account_role
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
DECLARE
  v_account_id UUID;
  v_caller_role app.account_role;
  v_target_role app.account_role;
BEGIN
  SELECT account_id, role INTO v_account_id, v_caller_role
  FROM app.account_memberships
  WHERE user_id = p_caller_id
  FOR UPDATE;
  IF NOT FOUND OR v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'changing member roles requires an account admin'
      USING ERRCODE = '42501';
  END IF;
  IF p_target_user_id = p_caller_id OR p_new_role = 'owner' THEN
    RAISE EXCEPTION 'cannot change your own role or assign owner through this operation'
      USING ERRCODE = '22023';
  END IF;

  SELECT role INTO v_target_role
  FROM app.account_memberships
  WHERE user_id = p_target_user_id
    AND account_id = v_account_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'target user is not a member of this account'
      USING ERRCODE = '22023';
  END IF;
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'transfer ownership before changing the owner role'
      USING ERRCODE = '22023';
  END IF;

  UPDATE app.account_memberships
  SET role = p_new_role
  WHERE account_id = v_account_id AND user_id = p_target_user_id;
END
$$;

CREATE OR REPLACE FUNCTION app.remove_account_member(
  p_caller_id UUID,
  p_target_user_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
DECLARE
  v_account_id UUID;
  v_caller_role app.account_role;
  v_target_role app.account_role;
  v_name TEXT;
  v_email TEXT;
  v_personal_account_id UUID;
BEGIN
  SELECT account_id, role INTO v_account_id, v_caller_role
  FROM app.account_memberships
  WHERE user_id = p_caller_id
  FOR UPDATE;
  IF NOT FOUND OR v_caller_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'removing members requires an account admin'
      USING ERRCODE = '42501';
  END IF;
  IF p_target_user_id = p_caller_id THEN
    RAISE EXCEPTION 'cannot remove yourself'
      USING ERRCODE = '22023';
  END IF;

  SELECT m.role, u.name, u.email INTO v_target_role, v_name, v_email
  FROM app.account_memberships AS m
  JOIN app.users AS u ON u.id = m.user_id
  WHERE m.account_id = v_account_id AND m.user_id = p_target_user_id
  FOR UPDATE OF m, u;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'target user is not a member of this account'
      USING ERRCODE = '22023';
  END IF;
  IF v_target_role = 'owner' THEN
    RAISE EXCEPTION 'transfer ownership before removing the owner'
      USING ERRCODE = '22023';
  END IF;

  DELETE FROM app.account_memberships
  WHERE account_id = v_account_id AND user_id = p_target_user_id;
  INSERT INTO app.accounts (name, owner_user_id)
  VALUES (COALESCE(NULLIF(btrim(v_name), ''), v_email, 'My account'), p_target_user_id)
  RETURNING id INTO v_personal_account_id;
  INSERT INTO app.account_memberships (account_id, user_id, role)
  VALUES (v_personal_account_id, p_target_user_id, 'owner');

  RETURN v_personal_account_id;
END
$$;

CREATE OR REPLACE FUNCTION app.transfer_account_ownership(
  p_caller_id UUID,
  p_new_owner_user_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
DECLARE
  v_account_id UUID;
  v_caller_role app.account_role;
BEGIN
  SELECT account_id, role INTO v_account_id, v_caller_role
  FROM app.account_memberships
  WHERE user_id = p_caller_id
  FOR UPDATE;
  IF NOT FOUND OR v_caller_role <> 'owner' THEN
    RAISE EXCEPTION 'only the account owner can transfer ownership'
      USING ERRCODE = '42501';
  END IF;
  IF p_new_owner_user_id = p_caller_id THEN
    RAISE EXCEPTION 'user is already the owner'
      USING ERRCODE = '22023';
  END IF;
  PERFORM 1
  FROM app.account_memberships
  WHERE account_id = v_account_id AND user_id = p_new_owner_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'new owner must be a member of the account'
      USING ERRCODE = '22023';
  END IF;

  UPDATE app.account_memberships
  SET role = 'admin'
  WHERE account_id = v_account_id AND user_id = p_caller_id;
  UPDATE app.account_memberships
  SET role = 'owner'
  WHERE account_id = v_account_id AND user_id = p_new_owner_user_id;
  UPDATE app.accounts SET owner_user_id = p_new_owner_user_id
  WHERE id = v_account_id;
END
$$;

CREATE OR REPLACE FUNCTION app.revoke_account_invitation(
  p_user_id UUID,
  p_invitation_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
DECLARE
  v_role app.account_role;
  v_account_id UUID;
BEGIN
  SELECT account_id, role INTO v_account_id, v_role
  FROM app.account_memberships
  WHERE user_id = p_user_id;
  IF NOT FOUND OR v_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'revoking invitations requires an account admin'
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM app.account_invitations
  WHERE id = p_invitation_id
    AND account_id = v_account_id
    AND accepted_at IS NULL;
  RETURN FOUND;
END
$$;

ALTER FUNCTION app.auth_account_context(UUID) OWNER TO wacrm_migrator;
ALTER FUNCTION app.list_account_invitations(UUID) OWNER TO wacrm_migrator;
ALTER FUNCTION app.list_account_members(UUID) OWNER TO wacrm_migrator;
ALTER FUNCTION app.begin_owner_bootstrap(TEXT) OWNER TO wacrm_migrator;
ALTER FUNCTION app.complete_owner_bootstrap(UUID, TEXT) OWNER TO wacrm_migrator;
ALTER FUNCTION app.create_account_invitation(UUID, TEXT, TEXT, app.account_role, TEXT, TIMESTAMPTZ) OWNER TO wacrm_migrator;
ALTER FUNCTION app.peek_account_invitation(TEXT) OWNER TO wacrm_migrator;
ALTER FUNCTION app.reserve_account_invitation(TEXT) OWNER TO wacrm_migrator;
ALTER FUNCTION app.redeem_account_invitation(UUID, TEXT, TEXT) OWNER TO wacrm_migrator;
ALTER FUNCTION app.revoke_account_invitation(UUID, UUID) OWNER TO wacrm_migrator;
ALTER FUNCTION app.set_account_member_role(UUID, UUID, app.account_role) OWNER TO wacrm_migrator;
ALTER FUNCTION app.remove_account_member(UUID, UUID) OWNER TO wacrm_migrator;
ALTER FUNCTION app.transfer_account_ownership(UUID, UUID) OWNER TO wacrm_migrator;

REVOKE ALL ON FUNCTION app.auth_account_context(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.list_account_invitations(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.list_account_members(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.begin_owner_bootstrap(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.complete_owner_bootstrap(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.create_account_invitation(UUID, TEXT, TEXT, app.account_role, TEXT, TIMESTAMPTZ) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.peek_account_invitation(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.reserve_account_invitation(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.redeem_account_invitation(UUID, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.revoke_account_invitation(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.set_account_member_role(UUID, UUID, app.account_role) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.remove_account_member(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.transfer_account_ownership(UUID, UUID) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.auth_account_context(UUID) TO wacrm_auth;
GRANT EXECUTE ON FUNCTION app.list_account_invitations(UUID) TO wacrm_auth;
GRANT EXECUTE ON FUNCTION app.list_account_members(UUID) TO wacrm_auth;
GRANT EXECUTE ON FUNCTION app.begin_owner_bootstrap(TEXT) TO wacrm_auth;
GRANT EXECUTE ON FUNCTION app.complete_owner_bootstrap(UUID, TEXT) TO wacrm_auth;
GRANT EXECUTE ON FUNCTION app.create_account_invitation(UUID, TEXT, TEXT, app.account_role, TEXT, TIMESTAMPTZ) TO wacrm_auth;
GRANT EXECUTE ON FUNCTION app.peek_account_invitation(TEXT) TO wacrm_auth;
GRANT EXECUTE ON FUNCTION app.reserve_account_invitation(TEXT) TO wacrm_auth;
GRANT EXECUTE ON FUNCTION app.redeem_account_invitation(UUID, TEXT, TEXT) TO wacrm_auth;
GRANT EXECUTE ON FUNCTION app.revoke_account_invitation(UUID, UUID) TO wacrm_auth;
GRANT EXECUTE ON FUNCTION app.set_account_member_role(UUID, UUID, app.account_role) TO wacrm_auth;
GRANT EXECUTE ON FUNCTION app.remove_account_member(UUID, UUID) TO wacrm_auth;
GRANT EXECUTE ON FUNCTION app.transfer_account_ownership(UUID, UUID) TO wacrm_auth;

INSERT INTO app.schema_migrations (version)
VALUES ('0002_postgresql_authentication')
ON CONFLICT (version) DO NOTHING;
