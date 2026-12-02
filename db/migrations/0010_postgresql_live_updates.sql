-- Account-scoped presence and transactional invalidations for live updates.
-- Apply as wacrm_migrator (or a database administrator), never as a runtime role.

CREATE TABLE IF NOT EXISTS app.member_presence (
  account_id UUID NOT NULL,
  user_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'away')),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, user_id),
  FOREIGN KEY (account_id, user_id)
    REFERENCES app.account_memberships(account_id, user_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS member_presence_account_idx
  ON app.member_presence (account_id);

ALTER TABLE app.member_presence OWNER TO wacrm_migrator;
ALTER TABLE app.member_presence ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.member_presence FROM PUBLIC;
GRANT SELECT, INSERT ON app.member_presence TO wacrm_app;
GRANT UPDATE (status, last_seen_at) ON app.member_presence TO wacrm_app;

DROP POLICY IF EXISTS member_presence_read ON app.member_presence;
CREATE POLICY member_presence_read ON app.member_presence
  FOR SELECT TO wacrm_app
  USING (
    account_id = app.current_account_id()
    AND app.has_account_role('viewer'::app.account_role)
  );

DROP POLICY IF EXISTS member_presence_write ON app.member_presence;
CREATE POLICY member_presence_write ON app.member_presence
  FOR INSERT TO wacrm_app
  WITH CHECK (
    account_id = app.current_account_id()
    AND user_id = app.current_user_id()
    AND app.has_account_role('viewer'::app.account_role)
  );

DROP POLICY IF EXISTS member_presence_update ON app.member_presence;
CREATE POLICY member_presence_update ON app.member_presence
  FOR UPDATE TO wacrm_app
  USING (
    account_id = app.current_account_id()
    AND user_id = app.current_user_id()
    AND app.has_account_role('viewer'::app.account_role)
  )
  WITH CHECK (
    account_id = app.current_account_id()
    AND user_id = app.current_user_id()
    AND app.has_account_role('viewer'::app.account_role)
  );

CREATE OR REPLACE FUNCTION app.publish_live_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, app
AS $$
DECLARE
  v_row JSONB;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_row := to_jsonb(OLD);
  ELSE
    v_row := to_jsonb(NEW);
  END IF;

  PERFORM pg_notify(
    'app_live_events',
    jsonb_build_object(
      'table', TG_TABLE_NAME,
      'operation', TG_OP,
      'id', v_row ->> 'id',
      'account_id', v_row ->> 'account_id',
      'conversation_id', v_row ->> 'conversation_id',
      'user_id', v_row ->> 'user_id'
    )::text
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;

ALTER FUNCTION app.publish_live_event() OWNER TO wacrm_migrator;
REVOKE ALL ON FUNCTION app.publish_live_event() FROM PUBLIC;

DROP TRIGGER IF EXISTS messages_publish_live_event ON app.messages;
CREATE TRIGGER messages_publish_live_event
  AFTER INSERT OR UPDATE OR DELETE ON app.messages
  FOR EACH ROW EXECUTE FUNCTION app.publish_live_event();

DROP TRIGGER IF EXISTS conversations_publish_live_event ON app.conversations;
CREATE TRIGGER conversations_publish_live_event
  AFTER INSERT OR UPDATE OR DELETE ON app.conversations
  FOR EACH ROW EXECUTE FUNCTION app.publish_live_event();

DROP TRIGGER IF EXISTS message_reactions_publish_live_event ON app.message_reactions;
CREATE TRIGGER message_reactions_publish_live_event
  AFTER INSERT OR UPDATE OR DELETE ON app.message_reactions
  FOR EACH ROW EXECUTE FUNCTION app.publish_live_event();

DROP TRIGGER IF EXISTS notifications_publish_live_event ON app.notifications;
CREATE TRIGGER notifications_publish_live_event
  AFTER INSERT OR UPDATE OR DELETE ON app.notifications
  FOR EACH ROW EXECUTE FUNCTION app.publish_live_event();

DROP TRIGGER IF EXISTS member_presence_publish_live_event ON app.member_presence;
CREATE TRIGGER member_presence_publish_live_event
  AFTER INSERT OR UPDATE OR DELETE ON app.member_presence
  FOR EACH ROW EXECUTE FUNCTION app.publish_live_event();

INSERT INTO app.schema_migrations (version)
VALUES ('0010_postgresql_live_updates')
ON CONFLICT (version) DO NOTHING;
