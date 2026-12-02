-- Run against an isolated database after migrations 0001–0006.
-- The invoking role must be able to SET ROLE to wacrm_migrator and wacrm_app.

\set ON_ERROR_STOP on

BEGIN;
SET LOCAL ROLE wacrm_migrator;

INSERT INTO app.users (id, email, name)
VALUES
  ('00000000-0000-0000-0000-000000000301', 'settings-owner-a@example.test', 'Owner A'),
  ('00000000-0000-0000-0000-000000000302', 'settings-owner-b@example.test', 'Owner B'),
  ('00000000-0000-0000-0000-000000000303', 'settings-viewer-a@example.test', 'Viewer A')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.accounts (id, name, owner_user_id)
VALUES
  ('10000000-0000-0000-0000-000000000301', 'Settings Account A',
   '00000000-0000-0000-0000-000000000301'),
  ('10000000-0000-0000-0000-000000000302', 'Settings Account B',
   '00000000-0000-0000-0000-000000000302')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.account_memberships (account_id, user_id, role)
VALUES
  ('10000000-0000-0000-0000-000000000301',
   '00000000-0000-0000-0000-000000000301', 'owner'),
  ('10000000-0000-0000-0000-000000000301',
   '00000000-0000-0000-0000-000000000303', 'viewer'),
  ('10000000-0000-0000-0000-000000000302',
   '00000000-0000-0000-0000-000000000302', 'owner')
ON CONFLICT (account_id, user_id) DO NOTHING;
COMMIT;

BEGIN;
SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000303',
  '10000000-0000-0000-0000-000000000301'
);

DO $$
DECLARE
  updated_rows INTEGER;
BEGIN
  IF (SELECT count(*) FROM app.accounts) <> 1
     OR EXISTS (
       SELECT 1 FROM app.accounts
       WHERE id = '10000000-0000-0000-0000-000000000302'
     )
  THEN
    RAISE EXCEPTION 'viewer can read outside its account';
  END IF;

  UPDATE app.accounts
  SET default_currency = 'EUR'
  WHERE id = app.current_account_id();
  GET DIAGNOSTICS updated_rows = ROW_COUNT;
  IF updated_rows <> 0 THEN
    RAISE EXCEPTION 'viewer was allowed to update account settings';
  END IF;
END
$$;
ROLLBACK;

BEGIN;
SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000301',
  '10000000-0000-0000-0000-000000000301'
);
UPDATE app.accounts
SET default_currency = 'EUR', reply_target_minutes = 30
WHERE id = app.current_account_id();
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.accounts
    WHERE id = app.current_account_id()
      AND default_currency = 'EUR'
      AND reply_target_minutes = 30
  ) THEN
    RAISE EXCEPTION 'admin could not update account preferences';
  END IF;
END
$$;
ROLLBACK;
