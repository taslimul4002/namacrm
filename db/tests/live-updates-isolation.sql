-- Run against an isolated database after migrations 0001-0010.
-- The invoking role must be able to SET ROLE to wacrm_migrator and wacrm_app.

\set ON_ERROR_STOP on

BEGIN;
SET LOCAL ROLE wacrm_migrator;

INSERT INTO app.users (id, email, name) VALUES
  ('00000000-0000-0000-0000-000000001001', 'live-owner-a@example.test', 'Owner A'),
  ('00000000-0000-0000-0000-000000001002', 'live-agent-a@example.test', 'Agent A'),
  ('00000000-0000-0000-0000-000000001003', 'live-owner-b@example.test', 'Owner B');
INSERT INTO app.accounts (id, name, owner_user_id) VALUES
  ('10000000-0000-0000-0000-000000001001', 'Live A', '00000000-0000-0000-0000-000000001001'),
  ('10000000-0000-0000-0000-000000001002', 'Live B', '00000000-0000-0000-0000-000000001003');
INSERT INTO app.account_memberships (account_id, user_id, role) VALUES
  ('10000000-0000-0000-0000-000000001001', '00000000-0000-0000-0000-000000001001', 'owner'),
  ('10000000-0000-0000-0000-000000001001', '00000000-0000-0000-0000-000000001002', 'agent'),
  ('10000000-0000-0000-0000-000000001002', '00000000-0000-0000-0000-000000001003', 'owner');
INSERT INTO app.member_presence (account_id, user_id, status) VALUES
  ('10000000-0000-0000-0000-000000001001', '00000000-0000-0000-0000-000000001001', 'online'),
  ('10000000-0000-0000-0000-000000001001', '00000000-0000-0000-0000-000000001002', 'away'),
  ('10000000-0000-0000-0000-000000001002', '00000000-0000-0000-0000-000000001003', 'online');

SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000001001',
  '10000000-0000-0000-0000-000000001001'
);

DO $$
BEGIN
  IF (SELECT count(*) FROM app.member_presence) <> 2
     OR EXISTS (
       SELECT 1 FROM app.member_presence
       WHERE account_id = '10000000-0000-0000-0000-000000001002'
     ) THEN
    RAISE EXCEPTION 'presence read escaped the authenticated account';
  END IF;

  BEGIN
    INSERT INTO app.member_presence (account_id, user_id, status)
    VALUES (
      '10000000-0000-0000-0000-000000001002',
      '00000000-0000-0000-0000-000000001003',
      'online'
    );
    RAISE EXCEPTION 'presence write escaped the authenticated account';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  UPDATE app.member_presence SET status = 'away'
  WHERE account_id = '10000000-0000-0000-0000-000000001001'
    AND user_id = '00000000-0000-0000-0000-000000001001';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'member could not update their own presence';
  END IF;

  IF (
    SELECT count(*)
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app'
      AND t.tgname IN (
        'messages_publish_live_event',
        'conversations_publish_live_event',
        'message_reactions_publish_live_event',
        'notifications_publish_live_event',
        'member_presence_publish_live_event'
      )
      AND NOT t.tgisinternal
  ) <> 5 THEN
    RAISE EXCEPTION 'live event triggers are not installed on every table';
  END IF;
END
$$;

ROLLBACK;
