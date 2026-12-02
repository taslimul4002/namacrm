-- Run against an isolated database after migrations 0001–0009.
-- The invoking role must be able to SET ROLE to wacrm_migrator,
-- wacrm_app, and wacrm_worker.

\set ON_ERROR_STOP on

BEGIN;
SET LOCAL ROLE wacrm_migrator;

INSERT INTO app.users (id, email, name)
VALUES
  ('00000000-0000-0000-0000-000000000901', 'wa-owner-a@example.test', 'Owner A'),
  ('00000000-0000-0000-0000-000000000902', 'wa-owner-b@example.test', 'Owner B'),
  ('00000000-0000-0000-0000-000000000903', 'wa-admin-a@example.test', 'Admin A'),
  ('00000000-0000-0000-0000-000000000904', 'wa-viewer-a@example.test', 'Viewer A')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.accounts (id, name, owner_user_id)
VALUES
  ('10000000-0000-0000-0000-000000000901', 'WhatsApp Account A',
   '00000000-0000-0000-0000-000000000901'),
  ('10000000-0000-0000-0000-000000000902', 'WhatsApp Account B',
   '00000000-0000-0000-0000-000000000902')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.account_memberships (account_id, user_id, role)
VALUES
  ('10000000-0000-0000-0000-000000000901',
   '00000000-0000-0000-0000-000000000901', 'owner'),
  ('10000000-0000-0000-0000-000000000901',
   '00000000-0000-0000-0000-000000000903', 'admin'),
  ('10000000-0000-0000-0000-000000000901',
   '00000000-0000-0000-0000-000000000904', 'viewer'),
  ('10000000-0000-0000-0000-000000000902',
   '00000000-0000-0000-0000-000000000902', 'owner')
ON CONFLICT (account_id, user_id) DO NOTHING;

INSERT INTO app.whatsapp_config
  (id, account_id, user_id, phone_number_id, access_token)
VALUES
  ('20000000-0000-0000-0000-000000000901',
   '10000000-0000-0000-0000-000000000901',
   '00000000-0000-0000-0000-000000000903', 'wa-phone-a', 'cipher-a'),
  ('20000000-0000-0000-0000-000000000902',
   '10000000-0000-0000-0000-000000000902',
   '00000000-0000-0000-0000-000000000902', 'wa-phone-b', 'cipher-b')
ON CONFLICT (id) DO NOTHING;
COMMIT;

BEGIN;
SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000904',
  '10000000-0000-0000-0000-000000000901'
);

DO $$
DECLARE
  affected INTEGER;
BEGIN
  IF (SELECT count(*) FROM app.whatsapp_config) <> 1
     OR EXISTS (
       SELECT 1 FROM app.whatsapp_config
       WHERE account_id = '10000000-0000-0000-0000-000000000902'
     )
  THEN
    RAISE EXCEPTION 'WhatsApp config is visible outside the current account';
  END IF;

  UPDATE app.whatsapp_config SET access_token = 'viewer-write'
  WHERE account_id = app.current_account_id();
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN
    RAISE EXCEPTION 'viewer was allowed to update WhatsApp credentials';
  END IF;

  BEGIN
    PERFORM app.whatsapp_phone_number_claimed_elsewhere('wa-phone-b');
    RAISE EXCEPTION 'viewer was allowed to check cross-account number claims';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;
ROLLBACK;

BEGIN;
SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000903',
  '10000000-0000-0000-0000-000000000901'
);

DO $$
DECLARE
  affected INTEGER;
BEGIN
  IF NOT app.whatsapp_phone_number_claimed_elsewhere('wa-phone-b')
     OR app.whatsapp_phone_number_claimed_elsewhere('wa-phone-a')
  THEN
    RAISE EXCEPTION 'admin phone-number ownership check returned incorrect results';
  END IF;

  BEGIN
    INSERT INTO app.whatsapp_config
      (account_id, user_id, phone_number_id, access_token)
    VALUES (
      app.current_account_id(),
      app.current_user_id(),
      'wa-phone-b',
      'cipher-duplicate'
    );
    RAISE EXCEPTION 'phone-number uniqueness did not prevent a cross-account claim';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  UPDATE app.whatsapp_config SET status = 'connected'
  WHERE account_id = app.current_account_id();
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'account admin could not update WhatsApp configuration';
  END IF;
END
$$;
ROLLBACK;

BEGIN;
SET LOCAL ROLE wacrm_worker;
SELECT app.set_worker_tenant_context(
  '10000000-0000-0000-0000-000000000901'
);

DO $$
BEGIN
  IF (SELECT count(*) FROM app.whatsapp_config) <> 1
     OR EXISTS (
       SELECT 1 FROM app.whatsapp_config
       WHERE account_id = '10000000-0000-0000-0000-000000000902'
     )
  THEN
    RAISE EXCEPTION 'worker WhatsApp config reads are not tenant scoped';
  END IF;
END
$$;
ROLLBACK;
