-- Run against an isolated database after migrations 0001–0008.
-- The invoking role must be able to SET ROLE to wacrm_migrator and wacrm_app.

\set ON_ERROR_STOP on

BEGIN;
SET LOCAL ROLE wacrm_migrator;

INSERT INTO app.users (id, email, name) VALUES
  ('00000000-0000-0000-0000-000000000801', 'notifications-owner-a@example.test', 'Owner A'),
  ('00000000-0000-0000-0000-000000000802', 'notifications-agent-a@example.test', 'Agent A'),
  ('00000000-0000-0000-0000-000000000803', 'notifications-owner-b@example.test', 'Owner B'),
  ('00000000-0000-0000-0000-000000000804', 'notifications-agent-b@example.test', 'Agent B');
INSERT INTO app.accounts (id, name, owner_user_id) VALUES
  ('10000000-0000-0000-0000-000000000801', 'Notifications A', '00000000-0000-0000-0000-000000000801'),
  ('10000000-0000-0000-0000-000000000802', 'Notifications B', '00000000-0000-0000-0000-000000000803');
INSERT INTO app.account_memberships (account_id, user_id, role) VALUES
  ('10000000-0000-0000-0000-000000000801', '00000000-0000-0000-0000-000000000801', 'owner'),
  ('10000000-0000-0000-0000-000000000801', '00000000-0000-0000-0000-000000000802', 'agent'),
  ('10000000-0000-0000-0000-000000000802', '00000000-0000-0000-0000-000000000803', 'owner'),
  ('10000000-0000-0000-0000-000000000802', '00000000-0000-0000-0000-000000000802', 'agent');
INSERT INTO app.contacts (id, account_id, user_id, phone, name) VALUES
  ('20000000-0000-0000-0000-000000000801', '10000000-0000-0000-0000-000000000801', '00000000-0000-0000-0000-000000000801', '+14155550801', 'Contact A'),
  ('20000000-0000-0000-0000-000000000802', '10000000-0000-0000-0000-000000000802', '00000000-0000-0000-0000-000000000803', '+14155550802', 'Contact B');
INSERT INTO app.conversations (id, account_id, user_id, contact_id) VALUES
  ('30000000-0000-0000-0000-000000000801', '10000000-0000-0000-0000-000000000801', '00000000-0000-0000-0000-000000000801', '20000000-0000-0000-0000-000000000801'),
  ('30000000-0000-0000-0000-000000000802', '10000000-0000-0000-0000-000000000802', '00000000-0000-0000-0000-000000000803', '20000000-0000-0000-0000-000000000802');

SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000801',
  '10000000-0000-0000-0000-000000000801'
);
UPDATE app.conversations
SET assigned_agent_id = '00000000-0000-0000-0000-000000000802'
WHERE id = '30000000-0000-0000-0000-000000000801';
SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000803',
  '10000000-0000-0000-0000-000000000802'
);
UPDATE app.conversations
SET assigned_agent_id = '00000000-0000-0000-0000-000000000802'
WHERE id = '30000000-0000-0000-0000-000000000802';

SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000802',
  '10000000-0000-0000-0000-000000000801'
);
DO $$
DECLARE
  v_notification UUID;
BEGIN
  IF (SELECT count(*) FROM app.notifications) <> 1
     OR (SELECT count(*) FROM app.list_my_notifications()) <> 1 THEN
    RAISE EXCEPTION 'recipient cannot see their assignment notification';
  END IF;

  SELECT id INTO v_notification
  FROM app.notifications
  WHERE user_id = '00000000-0000-0000-0000-000000000802';

  IF NOT EXISTS (
    SELECT 1 FROM app.list_my_notifications()
    WHERE actor_name = 'Owner A' AND contact_name = 'Contact A'
  ) THEN
    RAISE EXCEPTION 'notification details were not resolved';
  END IF;

  UPDATE app.notifications SET read_at = now()
  WHERE account_id = '10000000-0000-0000-0000-000000000802'
    AND user_id = '00000000-0000-0000-0000-000000000802';
  IF FOUND THEN
    RAISE EXCEPTION 'recipient can update a notification from another account';
  END IF;

  UPDATE app.notifications SET read_at = now()
  WHERE id = v_notification;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'recipient could not mark notification read';
  END IF;
END
$$;

SELECT app.set_tenant_context(
  '00000000-0000-0000-0000-000000000802',
  '10000000-0000-0000-0000-000000000802'
);
DO $$
BEGIN
  IF (SELECT count(*) FROM app.notifications) <> 1
     OR (SELECT count(*) FROM app.list_my_notifications()) <> 1 THEN
    RAISE EXCEPTION 'account B recipient cannot see their own notification';
  END IF;
  IF EXISTS (SELECT 1 FROM app.notifications WHERE read_at IS NOT NULL) THEN
    RAISE EXCEPTION 'reading account A notification changed account B notification';
  END IF;
END
$$;

ROLLBACK;
