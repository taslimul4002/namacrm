-- Run after media-storage-isolation.sql by connecting as the actual
-- wacrm_worker login; SET ROLE from an administrator is not equivalent.
\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
  IF session_user <> 'wacrm_worker' THEN
    RAISE EXCEPTION 'connect as the actual wacrm_worker login';
  END IF;
END
$$;

SELECT app.set_worker_tenant_context(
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
     OR NOT EXISTS (
       SELECT 1 FROM app.media_objects
       WHERE id = '20000000-0000-0000-0000-000000000205'
     )
     OR EXISTS (
       SELECT 1 FROM app.media_objects
       WHERE id = '20000000-0000-0000-0000-000000000203'
     )
  THEN
    RAISE EXCEPTION 'worker media reads are not scoped to its derived account';
  END IF;
END
$$;

INSERT INTO app.media_objects
  (id, account_id, created_by_user_id, category, storage_path,
   original_name, content_type, byte_size)
VALUES (
  '20000000-0000-0000-0000-000000000206',
  '10000000-0000-0000-0000-000000000201',
  app.current_user_id(),
  'inbound',
  '10000000-0000-0000-0000-000000000201/20000000-0000-0000-0000-000000000206',
  'inbound.jpg', 'image/jpeg', 10
)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app.media_objects
    WHERE id = '20000000-0000-0000-0000-000000000206'
      AND account_id = app.current_account_id()
      AND created_by_user_id = app.current_user_id()
  ) THEN
    RAISE EXCEPTION 'worker could not create account-scoped inbound media';
  END IF;
END
$$;

ROLLBACK;
