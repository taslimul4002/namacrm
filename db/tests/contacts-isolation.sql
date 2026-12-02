-- Run against an isolated database after migrations 0001–0003.
-- The invoking role must be able to SET ROLE to wacrm_migrator and wacrm_app.

\set ON_ERROR_STOP on

BEGIN;
SET LOCAL ROLE wacrm_migrator;

INSERT INTO app.users (id, email, name)
VALUES
  ('00000000-0000-0000-0000-000000000101', 'contacts-owner-a@example.test', 'Owner A'),
  ('00000000-0000-0000-0000-000000000102', 'contacts-owner-b@example.test', 'Owner B'),
  ('00000000-0000-0000-0000-000000000103', 'contacts-viewer-a@example.test', 'Viewer A')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.accounts (id, name, owner_user_id)
VALUES
  ('10000000-0000-0000-0000-000000000101', 'Contacts Account A',
   '00000000-0000-0000-0000-000000000101'),
  ('10000000-0000-0000-0000-000000000102', 'Contacts Account B',
   '00000000-0000-0000-0000-000000000102')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.account_memberships (account_id, user_id, role)
VALUES
  ('10000000-0000-0000-0000-000000000101',
   '00000000-0000-0000-0000-000000000101', 'owner'),
  ('10000000-0000-0000-0000-000000000101',
   '00000000-0000-0000-0000-000000000103', 'viewer'),
  ('10000000-0000-0000-0000-000000000102',
   '00000000-0000-0000-0000-000000000102', 'owner')
ON CONFLICT (account_id, user_id) DO NOTHING;

INSERT INTO app.contacts (id, user_id, account_id, phone, name)
VALUES
  ('20000000-0000-0000-0000-000000000101',
   '00000000-0000-0000-0000-000000000101',
   '10000000-0000-0000-0000-000000000101', '+14155550101', 'Contact A'),
  ('20000000-0000-0000-0000-000000000102',
   '00000000-0000-0000-0000-000000000102',
   '10000000-0000-0000-0000-000000000102', '+14155550102', 'Contact B')
ON CONFLICT (id) DO NOTHING;
COMMIT;

BEGIN;
SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000101',
  '10000000-0000-0000-0000-000000000101'
);

DO $$
BEGIN
  IF (SELECT count(*) FROM app.contacts) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM app.contacts
       WHERE id = '20000000-0000-0000-0000-000000000101'
     )
     OR EXISTS (
       SELECT 1 FROM app.contacts
       WHERE id = '20000000-0000-0000-0000-000000000102'
     )
  THEN
    RAISE EXCEPTION 'contacts tenant A can read outside its account';
  END IF;
END
$$;
COMMIT;

BEGIN;
SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000103',
  '10000000-0000-0000-0000-000000000101'
);

DO $$
BEGIN
  IF (SELECT count(*) FROM app.contacts) <> 1 THEN
    RAISE EXCEPTION 'viewer cannot read account contacts';
  END IF;

  BEGIN
    INSERT INTO app.contacts (user_id, account_id, phone)
    VALUES (
      app.current_user_id(),
      app.current_account_id(),
      '+14155550103'
    );
    RAISE EXCEPTION 'viewer was allowed to create a contact';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;
END
$$;
ROLLBACK;
