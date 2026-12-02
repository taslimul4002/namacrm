-- Account-scoped assignment notifications for the PostgreSQL inbox.
-- Apply as wacrm_migrator (or a database administrator), never as a runtime role.

CREATE TABLE IF NOT EXISTS app.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'conversation_assigned'
    CHECK (type IN ('conversation_assigned')),
  conversation_id UUID NOT NULL
    REFERENCES app.conversations(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES app.contacts(id) ON DELETE SET NULL,
  actor_user_id UUID REFERENCES app.users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  body TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS notifications_account_user_created_idx
  ON app.notifications (account_id, user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_account_user_unread_idx
  ON app.notifications (account_id, user_id)
  WHERE read_at IS NULL;

ALTER TABLE app.notifications OWNER TO wacrm_migrator;
ALTER TABLE app.notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.notifications FROM PUBLIC;
GRANT SELECT ON app.notifications TO wacrm_app;
GRANT UPDATE (read_at) ON app.notifications TO wacrm_app;

DROP POLICY IF EXISTS notifications_recipient_read ON app.notifications;
CREATE POLICY notifications_recipient_read ON app.notifications
  FOR SELECT TO wacrm_app
  USING (
    account_id = app.current_account_id()
    AND user_id = app.current_user_id()
  );

DROP POLICY IF EXISTS notifications_recipient_mark_read ON app.notifications;
CREATE POLICY notifications_recipient_mark_read ON app.notifications
  FOR UPDATE TO wacrm_app
  USING (
    account_id = app.current_account_id()
    AND user_id = app.current_user_id()
  )
  WITH CHECK (
    account_id = app.current_account_id()
    AND user_id = app.current_user_id()
  );

CREATE OR REPLACE FUNCTION app.list_my_notifications()
RETURNS TABLE (
  id UUID,
  account_id UUID,
  user_id UUID,
  type TEXT,
  conversation_id UUID,
  contact_id UUID,
  actor_user_id UUID,
  title TEXT,
  body TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ,
  actor_name TEXT,
  contact_name TEXT,
  contact_phone TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
  SELECT n.id, n.account_id, n.user_id, n.type, n.conversation_id,
         n.contact_id, n.actor_user_id, n.title, n.body, n.read_at,
         n.created_at, actor.name,
         COALESCE(NULLIF(c.name, ''), c.phone), c.phone
  FROM app.notifications AS n
  LEFT JOIN app.users AS actor ON actor.id = n.actor_user_id
  LEFT JOIN app.contacts AS c
    ON c.id = n.contact_id AND c.account_id = n.account_id
  WHERE n.account_id = app.current_account_id()
    AND n.user_id = app.current_user_id()
  ORDER BY n.created_at DESC
  LIMIT 100
$$;

ALTER FUNCTION app.list_my_notifications() OWNER TO wacrm_migrator;
REVOKE ALL ON FUNCTION app.list_my_notifications() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.list_my_notifications() TO wacrm_app;

CREATE OR REPLACE FUNCTION app.notify_conversation_assigned()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
DECLARE
  v_actor UUID := app.current_user_id();
  v_contact_name TEXT;
  v_actor_name TEXT;
BEGIN
  IF NEW.assigned_agent_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  IF v_actor IS NOT NULL AND v_actor = NEW.assigned_agent_id THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM app.account_memberships
    WHERE account_id = NEW.account_id
      AND user_id = NEW.assigned_agent_id
  ) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(c.name, ''), c.phone)
  INTO v_contact_name
  FROM app.contacts AS c
  WHERE c.id = NEW.contact_id
    AND c.account_id = NEW.account_id;

  SELECT NULLIF(u.name, '') INTO v_actor_name
  FROM app.users AS u
  WHERE u.id = v_actor;

  INSERT INTO app.notifications (
    account_id, user_id, type, conversation_id, contact_id,
    actor_user_id, title, body
  )
  VALUES (
    NEW.account_id,
    NEW.assigned_agent_id,
    'conversation_assigned',
    NEW.id,
    NEW.contact_id,
    v_actor,
    'New conversation assigned',
    COALESCE(v_actor_name, 'Someone') || ' assigned you a conversation with ' ||
      COALESCE(v_contact_name, 'a contact')
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'Failed to create assignment notification for conversation %: %',
    NEW.id, SQLERRM;
  RETURN NEW;
END
$$;

ALTER FUNCTION app.notify_conversation_assigned() OWNER TO wacrm_migrator;
REVOKE ALL ON FUNCTION app.notify_conversation_assigned() FROM PUBLIC;

DROP TRIGGER IF EXISTS conversations_notify_assignment ON app.conversations;
CREATE TRIGGER conversations_notify_assignment
  AFTER INSERT OR UPDATE OF assigned_agent_id ON app.conversations
  FOR EACH ROW EXECUTE FUNCTION app.notify_conversation_assigned();

INSERT INTO app.schema_migrations (version)
VALUES ('0008_postgresql_notifications')
ON CONFLICT (version) DO NOTHING;
