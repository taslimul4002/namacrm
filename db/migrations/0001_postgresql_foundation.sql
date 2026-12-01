-- PostgreSQL foundation for the Supabase-to-PostgreSQL migration.
--
-- This migration deliberately does not recreate CRM tables yet. Those tables
-- are migrated with their server-side repositories in later vertical slices.
-- Session 3 must use app.users.id as the UUID identity referenced by them.
--
-- Apply as a dedicated migration owner (or a database administrator), never
-- as wacrm_app or wacrm_worker.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE SCHEMA IF NOT EXISTS app;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wacrm_migrator') THEN
    CREATE ROLE wacrm_migrator NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
      NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wacrm_app') THEN
    CREATE ROLE wacrm_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
      NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wacrm_worker') THEN
    CREATE ROLE wacrm_worker LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
      NOINHERIT NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

ALTER SCHEMA app OWNER TO wacrm_migrator;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO wacrm_app, wacrm_worker;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typnamespace = 'app'::regnamespace
                 AND typname = 'account_role') THEN
    CREATE TYPE app.account_role AS ENUM ('owner', 'admin', 'agent', 'viewer');
  END IF;
END
$$;
GRANT USAGE ON TYPE app.account_role TO wacrm_app, wacrm_worker;

CREATE TABLE IF NOT EXISTS app.schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE app.schema_migrations OWNER TO wacrm_migrator;
REVOKE ALL ON app.schema_migrations FROM PUBLIC;

-- Session 3 must map its authentication adapter to this UUID identity
-- contract. Passwords and sessions do not belong in this foundation.
CREATE TABLE IF NOT EXISTS app.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT users_email_not_blank CHECK (length(btrim(email)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx
  ON app.users (lower(email));

CREATE TABLE IF NOT EXISTS app.accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  owner_user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT accounts_name_not_blank CHECK (length(btrim(name)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS accounts_owner_user_id_idx
  ON app.accounts (owner_user_id);

CREATE TABLE IF NOT EXISTS app.account_memberships (
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  role app.account_role NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, user_id)
);

CREATE INDEX IF NOT EXISTS account_memberships_user_id_idx
  ON app.account_memberships (user_id, account_id);

ALTER TABLE app.users OWNER TO wacrm_migrator;
ALTER TABLE app.accounts OWNER TO wacrm_migrator;
ALTER TABLE app.account_memberships OWNER TO wacrm_migrator;

CREATE OR REPLACE FUNCTION app.current_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION app.current_account_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.account_id', true), '')::uuid
$$;

-- The application sets both values only after authenticating the request.
-- set_config(..., true) makes them transaction-local, so pooled connections
-- cannot retain a tenant after commit or rollback.
CREATE OR REPLACE FUNCTION app.set_tenant_context(
  p_user_id UUID,
  p_account_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM app.account_memberships m
    WHERE m.user_id = p_user_id
      AND m.account_id = p_account_id
  ) THEN
    RAISE EXCEPTION 'user is not a member of account'
      USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.user_id', p_user_id::text, true);
  PERFORM set_config('app.account_id', p_account_id::text, true);
END
$$;

CREATE OR REPLACE FUNCTION app.clear_tenant_context()
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config('app.user_id', '', true);
  PERFORM set_config('app.account_id', '', true);
END
$$;

ALTER FUNCTION app.current_user_id() OWNER TO wacrm_migrator;
ALTER FUNCTION app.current_account_id() OWNER TO wacrm_migrator;
ALTER FUNCTION app.set_tenant_context(UUID, UUID) OWNER TO wacrm_migrator;
ALTER FUNCTION app.clear_tenant_context() OWNER TO wacrm_migrator;

REVOKE ALL ON FUNCTION app.current_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.current_account_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.set_tenant_context(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.clear_tenant_context() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_user_id() TO wacrm_app, wacrm_worker;
GRANT EXECUTE ON FUNCTION app.current_account_id() TO wacrm_app, wacrm_worker;
GRANT EXECUTE ON FUNCTION app.set_tenant_context(UUID, UUID) TO wacrm_app, wacrm_worker;
GRANT EXECUTE ON FUNCTION app.clear_tenant_context() TO wacrm_app, wacrm_worker;

ALTER TABLE app.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.account_memberships ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS users_current_user ON app.users;
CREATE POLICY users_current_user ON app.users
  FOR SELECT TO wacrm_app, wacrm_worker
  USING (id = app.current_user_id());

DROP POLICY IF EXISTS accounts_current_tenant ON app.accounts;
CREATE POLICY accounts_current_tenant ON app.accounts
  FOR SELECT TO wacrm_app, wacrm_worker
  USING (id = app.current_account_id());

DROP POLICY IF EXISTS memberships_current_tenant ON app.account_memberships;
CREATE POLICY memberships_current_tenant ON app.account_memberships
  FOR SELECT TO wacrm_app, wacrm_worker
  USING (account_id = app.current_account_id());

REVOKE ALL ON app.users, app.accounts, app.account_memberships
  FROM PUBLIC;
GRANT SELECT ON app.users, app.accounts, app.account_memberships
  TO wacrm_app, wacrm_worker;

INSERT INTO app.schema_migrations (version)
VALUES ('0001_postgresql_foundation')
ON CONFLICT (version) DO NOTHING;

-- Future migrations are installed by the migration role, not by runtime
-- roles. Explicit grants are required for every new table and function.
ALTER DEFAULT PRIVILEGES FOR ROLE wacrm_migrator IN SCHEMA app
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
