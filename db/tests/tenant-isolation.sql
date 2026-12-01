-- Run against a fresh database after db/migrations/0001_postgresql_foundation.sql.
-- The invoking role must be able to SET ROLE to wacrm_migrator and wacrm_app.

\set ON_ERROR_STOP on

BEGIN;
SET LOCAL ROLE wacrm_migrator;

INSERT INTO app.users (id, email, name)
VALUES
  ('00000000-0000-0000-0000-000000000001', 'tenant-a@example.test', 'Tenant A'),
  ('00000000-0000-0000-0000-000000000002', 'tenant-b@example.test', 'Tenant B')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.accounts (id, name, owner_user_id)
VALUES
  ('10000000-0000-0000-0000-000000000001', 'Account A',
   '00000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000002', 'Account B',
   '00000000-0000-0000-0000-000000000002')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.account_memberships (account_id, user_id, role)
VALUES
  ('10000000-0000-0000-0000-000000000001',
   '00000000-0000-0000-0000-000000000001', 'owner'),
  ('10000000-0000-0000-0000-000000000002',
   '00000000-0000-0000-0000-000000000002', 'owner')
ON CONFLICT (account_id, user_id) DO NOTHING;

SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000001'
);

DO $$
BEGIN
  IF (SELECT count(*) FROM app.accounts) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM app.accounts
       WHERE id = '10000000-0000-0000-0000-000000000001'
     )
  THEN
    RAISE EXCEPTION 'tenant A can see data outside its account';
  END IF;
  IF EXISTS (
    SELECT 1 FROM app.accounts
    WHERE id = '10000000-0000-0000-0000-000000000002'
  ) THEN
    RAISE EXCEPTION 'tenant A can read tenant B';
  END IF;
END
$$;

COMMIT;

-- The context was transaction-local. A fresh transaction on the same
-- connection must not inherit tenant A.
DO $$
BEGIN
  IF current_setting('app.account_id', true) <> ''
     OR current_setting('app.user_id', true) <> ''
  THEN
    RAISE EXCEPTION 'tenant context survived commit on a pooled connection';
  END IF;
END
$$;

BEGIN;
SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000002',
  '10000000-0000-0000-0000-000000000002'
);

DO $$
BEGIN
  IF (SELECT count(*) FROM app.accounts) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM app.accounts
       WHERE id = '10000000-0000-0000-0000-000000000002'
     )
  THEN
    RAISE EXCEPTION 'tenant B context did not select account B';
  END IF;
END
$$;
ROLLBACK;

-- A user cannot establish a context for an account where it has no
-- membership, even though the function is SECURITY DEFINER.
BEGIN;
SET LOCAL ROLE wacrm_app;
DO $$
BEGIN
  PERFORM app.set_tenant_context(
    '00000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000002'
  );
  RAISE EXCEPTION 'non-member tenant context was accepted';
EXCEPTION
  WHEN insufficient_privilege THEN NULL;
END
$$;
ROLLBACK;

SELECT CASE
  WHEN rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb
    THEN 'FAIL: wacrm_app is over-privileged'
  ELSE 'PASS: wacrm_app role restrictions'
END AS role_check
FROM pg_roles
WHERE rolname = 'wacrm_app';
