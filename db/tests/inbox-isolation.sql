-- Run only against an isolated database after migrations 0001, 0002, 0003,
-- 0004 and 0007, as a role allowed to SET ROLE to migrator and app.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL ROLE wacrm_migrator;
INSERT INTO app.users (id, email, name) VALUES
  ('00000000-0000-0000-0000-000000000701', 'inbox-owner-a@example.test', 'Owner A'),
  ('00000000-0000-0000-0000-000000000702', 'inbox-owner-b@example.test', 'Owner B'),
  ('00000000-0000-0000-0000-000000000703', 'inbox-viewer@example.test', 'Viewer'),
  ('00000000-0000-0000-0000-000000000704', 'inbox-agent@example.test', 'Agent');
INSERT INTO app.accounts (id, name, owner_user_id) VALUES
  ('10000000-0000-0000-0000-000000000701', 'Inbox A', '00000000-0000-0000-0000-000000000701'),
  ('10000000-0000-0000-0000-000000000702', 'Inbox B', '00000000-0000-0000-0000-000000000702');
INSERT INTO app.account_memberships (account_id, user_id, role) VALUES
  ('10000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-000000000701', 'owner'),
  ('10000000-0000-0000-0000-000000000702', '00000000-0000-0000-0000-000000000702', 'owner'),
  ('10000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-000000000703', 'viewer'),
  ('10000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-000000000704', 'agent');
INSERT INTO app.contacts (id, account_id, user_id, phone) VALUES
  ('20000000-0000-0000-0000-000000000701', '10000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-000000000701', '+14155550701'),
  ('20000000-0000-0000-0000-000000000702', '10000000-0000-0000-0000-000000000702', '00000000-0000-0000-0000-000000000702', '+14155550702');
INSERT INTO app.conversations (id, account_id, user_id, contact_id) VALUES
  ('30000000-0000-0000-0000-000000000701', '10000000-0000-0000-0000-000000000701', '00000000-0000-0000-0000-000000000701', '20000000-0000-0000-0000-000000000701'),
  ('30000000-0000-0000-0000-000000000702', '10000000-0000-0000-0000-000000000702', '00000000-0000-0000-0000-000000000702', '20000000-0000-0000-0000-000000000702');
INSERT INTO app.messages (id, account_id, conversation_id, sender_type) VALUES
  ('40000000-0000-0000-0000-000000000701', '10000000-0000-0000-0000-000000000701', '30000000-0000-0000-0000-000000000701', 'customer'),
  ('40000000-0000-0000-0000-000000000702', '10000000-0000-0000-0000-000000000702', '30000000-0000-0000-0000-000000000702', 'customer');
INSERT INTO app.message_reactions (account_id, conversation_id, message_id, actor_type, actor_id, emoji)
VALUES ('10000000-0000-0000-0000-000000000701', '30000000-0000-0000-0000-000000000701',
  '40000000-0000-0000-0000-000000000701', 'agent', '00000000-0000-0000-0000-000000000704', 'old');

SET LOCAL ROLE wacrm_app;
SELECT app.set_tenant_context('00000000-0000-0000-0000-000000000701', '10000000-0000-0000-0000-000000000701');
DO $$
BEGIN
  IF (SELECT count(*) FROM app.conversations) <> 1
     OR (SELECT count(*) FROM app.messages) <> 1 THEN
    RAISE EXCEPTION 'cross-account inbox read';
  END IF;
  IF (SELECT last_inbound_at FROM app.conversations
      WHERE id = '30000000-0000-0000-0000-000000000701') IS NULL THEN
    RAISE EXCEPTION 'message timestamp was not tracked';
  END IF;
  IF has_table_privilege(current_user, 'app.pending_message_statuses', 'SELECT') THEN
    RAISE EXCEPTION 'app role can read worker-only statuses';
  END IF;
  BEGIN
    UPDATE app.conversations SET assigned_agent_id = '00000000-0000-0000-0000-000000000702'
      WHERE id = '30000000-0000-0000-0000-000000000701';
    RAISE EXCEPTION 'cross-account assignee accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO app.messages (account_id, conversation_id, sender_type)
    VALUES ('10000000-0000-0000-0000-000000000701', '30000000-0000-0000-0000-000000000702', 'customer');
    RAISE EXCEPTION 'cross-account conversation accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO app.message_reactions (account_id, conversation_id, message_id, actor_type, emoji)
    VALUES ('10000000-0000-0000-0000-000000000701', '30000000-0000-0000-0000-000000000701', '40000000-0000-0000-0000-000000000701', 'customer', 'x');
    RAISE EXCEPTION 'app role may impersonate a customer reaction';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  INSERT INTO app.message_reactions (account_id, conversation_id, message_id, actor_type, actor_id, emoji)
  VALUES ('10000000-0000-0000-0000-000000000701', '30000000-0000-0000-0000-000000000701',
    '40000000-0000-0000-0000-000000000701', 'agent', app.current_user_id(), 'new')
  ON CONFLICT (message_id) WHERE actor_type = 'agent'
  DO UPDATE SET actor_id = EXCLUDED.actor_id, emoji = EXCLUDED.emoji;
  IF NOT EXISTS (SELECT 1 FROM app.message_reactions WHERE
    message_id = '40000000-0000-0000-0000-000000000701'
    AND actor_id = app.current_user_id() AND emoji = 'new') THEN
    RAISE EXCEPTION 'agent could not replace business reaction';
  END IF;
  BEGIN
    UPDATE app.message_reactions SET actor_id = '00000000-0000-0000-0000-000000000704'
      WHERE message_id = '40000000-0000-0000-0000-000000000701';
    RAISE EXCEPTION 'agent could impersonate another reaction actor';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;

SELECT app.set_tenant_context('00000000-0000-0000-0000-000000000703', '10000000-0000-0000-0000-000000000701');
DO $$
BEGIN
  IF (SELECT count(*) FROM app.messages) <> 1 THEN
    RAISE EXCEPTION 'viewer cannot read messages';
  END IF;
  UPDATE app.conversations SET status = 'closed'
    WHERE id = '30000000-0000-0000-0000-000000000701';
  IF FOUND THEN RAISE EXCEPTION 'viewer updated a conversation'; END IF;
  BEGIN
    INSERT INTO app.messages (account_id, conversation_id, sender_type)
    VALUES ('10000000-0000-0000-0000-000000000701', '30000000-0000-0000-0000-000000000701', 'agent');
    RAISE EXCEPTION 'viewer inserted a message';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$$;

SELECT app.set_tenant_context('00000000-0000-0000-0000-000000000701', '10000000-0000-0000-0000-000000000701');
UPDATE app.conversations SET assigned_agent_id = '00000000-0000-0000-0000-000000000703'
  WHERE id = '30000000-0000-0000-0000-000000000701';
SET LOCAL ROLE wacrm_migrator;
DELETE FROM app.account_memberships
  WHERE account_id = '10000000-0000-0000-0000-000000000701'
    AND user_id = '00000000-0000-0000-0000-000000000703';
DO $$
BEGIN
  IF (SELECT assigned_agent_id FROM app.conversations
      WHERE id = '30000000-0000-0000-0000-000000000701') IS NOT NULL THEN
    RAISE EXCEPTION 'removed member remains assigned';
  END IF;
END
$$;
ROLLBACK;
