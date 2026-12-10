-- Run against an isolated database after migrations 0001–0004.
-- The invoking role must be able to SET ROLE to wacrm_migrator and wacrm_app.

\set ON_ERROR_STOP on

BEGIN;
SET LOCAL ROLE wacrm_migrator;

INSERT INTO app.users (id, email, name)
VALUES
  ('00000000-0000-0000-0000-000000000201', 'media-owner-a@example.test', 'Owner A'),
  ('00000000-0000-0000-0000-000000000202', 'media-owner-b@example.test', 'Owner B'),
  ('00000000-0000-0000-0000-000000000203', 'media-viewer-a@example.test', 'Viewer A')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.accounts (id, name, owner_user_id)
VALUES
  ('10000000-0000-0000-0000-000000000201', 'Media Account A',
   '00000000-0000-0000-0000-000000000201'),
  ('10000000-0000-0000-0000-000000000202', 'Media Account B',
   '00000000-0000-0000-0000-000000000202')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.account_memberships (account_id, user_id, role)
VALUES
  ('10000000-0000-0000-0000-000000000201',
   '00000000-0000-0000-0000-000000000201', 'owner'),
  ('10000000-0000-0000-0000-000000000201',
   '00000000-0000-0000-0000-000000000203', 'viewer'),
  ('10000000-0000-0000-0000-000000000202',
   '00000000-0000-0000-0000-000000000202', 'owner')
ON CONFLICT (account_id, user_id) DO NOTHING;

INSERT INTO app.media_objects
  (id, account_id, created_by_user_id, category, storage_path,
   original_name, content_type, byte_size)
VALUES
  ('20000000-0000-0000-0000-000000000201',
   '10000000-0000-0000-0000-000000000201',
   '00000000-0000-0000-0000-000000000201',
   'avatar',
   '10000000-0000-0000-0000-000000000201/20000000-0000-0000-0000-000000000201',
   'avatar.png', 'image/png', 10),
  ('20000000-0000-0000-0000-000000000202',
   '10000000-0000-0000-0000-000000000201',
   '00000000-0000-0000-0000-000000000201',
   'chat',
   '10000000-0000-0000-0000-000000000201/20000000-0000-0000-0000-000000000202',
   'chat.pdf', 'application/pdf', 10),
  ('20000000-0000-0000-0000-000000000203',
   '10000000-0000-0000-0000-000000000202',
   '00000000-0000-0000-0000-000000000202',
   'chat',
   '10000000-0000-0000-0000-000000000202/20000000-0000-0000-0000-000000000203',
   'other.pdf', 'application/pdf', 10)
ON CONFLICT (id) DO NOTHING;
COMMIT;

BEGIN;
SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000203',
  '10000000-0000-0000-0000-000000000201'
);

DO $$
BEGIN
  IF NOT EXISTS (
       SELECT 1 FROM app.media_objects
       WHERE id = '20000000-0000-0000-0000-000000000201'
     )
     OR NOT EXISTS (
       SELECT 1 FROM app.media_objects
       WHERE id = '20000000-0000-0000-0000-000000000202'
     )
     OR EXISTS (
       SELECT 1 FROM app.media_objects
       WHERE id = '20000000-0000-0000-0000-000000000203'
     )
  THEN
    RAISE EXCEPTION 'media viewer can read outside its account';
  END IF;

  BEGIN
    INSERT INTO app.media_objects
      (id, account_id, created_by_user_id, category, storage_path,
       original_name, content_type, byte_size)
    VALUES (
      '20000000-0000-0000-0000-000000000204',
      app.current_account_id(),
      app.current_user_id(),
      'chat',
      '10000000-0000-0000-0000-000000000201/20000000-0000-0000-0000-000000000204',
      'unauthorized.pdf', 'application/pdf', 10
    );
    RAISE EXCEPTION 'viewer was allowed to create chat media';
  EXCEPTION
    WHEN insufficient_privilege THEN NULL;
  END;

  INSERT INTO app.media_objects
    (id, account_id, created_by_user_id, category, storage_path,
     original_name, content_type, byte_size)
  VALUES (
    '20000000-0000-0000-0000-000000000205',
    app.current_account_id(),
    app.current_user_id(),
    'avatar',
    '10000000-0000-0000-0000-000000000201/20000000-0000-0000-0000-000000000205',
    'viewer-avatar.png', 'image/png', 10
  )
  ON CONFLICT (id) DO NOTHING;
END
$$;
COMMIT;
