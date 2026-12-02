-- Inbox foundation. Apply after the contacts and media migrations.
-- This does not copy legacy Supabase data or switch webhook ingestion.

CREATE TABLE app.conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  contact_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'closed')),
  assigned_agent_id UUID,
  last_message_text TEXT,
  last_message_at TIMESTAMPTZ,
  unread_count INTEGER NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  first_inbound_at TIMESTAMPTZ,
  last_inbound_at TIMESTAMPTZ,
  last_reply_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  ai_autoreply_disabled BOOLEAN NOT NULL DEFAULT FALSE,
  ai_reply_count INTEGER NOT NULL DEFAULT 0 CHECK (ai_reply_count >= 0),
  ai_handoff_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, account_id),
  UNIQUE (account_id, contact_id),
  FOREIGN KEY (contact_id, account_id)
    REFERENCES app.contacts(id, account_id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, assigned_agent_id)
    REFERENCES app.account_memberships(account_id, user_id)
    ON DELETE SET NULL (assigned_agent_id)
);

CREATE INDEX conversations_account_last_message_idx
  ON app.conversations (account_id, last_message_at DESC NULLS LAST, id);

CREATE TABLE app.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL,
  sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'agent', 'bot')),
  sender_id UUID REFERENCES app.users(id) ON DELETE SET NULL,
  content_type TEXT NOT NULL DEFAULT 'text'
    CHECK (content_type IN ('text', 'image', 'document', 'audio', 'video',
                            'location', 'template', 'interactive')),
  content_text TEXT,
  media_url TEXT,
  media_type TEXT,
  template_name TEXT,
  message_id TEXT,
  status TEXT NOT NULL DEFAULT 'sent'
    CHECK (status IN ('sending', 'sent', 'delivered', 'read', 'failed')),
  reply_to_message_id UUID,
  interactive_reply_id TEXT,
  interactive_payload JSONB,
  ai_generated BOOLEAN NOT NULL DEFAULT FALSE,
  error_code INTEGER,
  error_title TEXT,
  error_details TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, conversation_id, account_id),
  FOREIGN KEY (conversation_id, account_id)
    REFERENCES app.conversations(id, account_id) ON DELETE CASCADE,
  FOREIGN KEY (reply_to_message_id, conversation_id, account_id)
    REFERENCES app.messages(id, conversation_id, account_id)
    ON DELETE SET NULL (reply_to_message_id)
);

CREATE UNIQUE INDEX messages_conversation_meta_id_idx
  ON app.messages (conversation_id, message_id) WHERE message_id IS NOT NULL;
CREATE INDEX messages_account_meta_id_idx
  ON app.messages (account_id, message_id) WHERE message_id IS NOT NULL;
CREATE INDEX messages_conversation_page_idx
  ON app.messages (account_id, conversation_id, created_at DESC, id DESC);

CREATE TABLE app.message_reactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL,
  message_id UUID NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('customer', 'agent')),
  actor_id UUID REFERENCES app.users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((actor_type = 'customer' AND actor_id IS NULL)
      OR (actor_type = 'agent' AND actor_id IS NOT NULL)),
  FOREIGN KEY (message_id, conversation_id, account_id)
    REFERENCES app.messages(id, conversation_id, account_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX message_reactions_customer_idx
  ON app.message_reactions (message_id) WHERE actor_type = 'customer';
CREATE UNIQUE INDEX message_reactions_agent_idx
  ON app.message_reactions (message_id) WHERE actor_type = 'agent';
CREATE INDEX message_reactions_conversation_idx
  ON app.message_reactions (account_id, conversation_id);

-- A status can arrive before its corresponding outbound message.
CREATE TABLE app.pending_message_statuses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  wamid TEXT NOT NULL,
  status TEXT NOT NULL,
  error_code INTEGER,
  error_title TEXT,
  error_details TEXT,
  status_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, wamid, status)
);
CREATE INDEX pending_message_statuses_created_idx
  ON app.pending_message_statuses (created_at);

ALTER TABLE app.conversations OWNER TO wacrm_migrator;
ALTER TABLE app.messages OWNER TO wacrm_migrator;
ALTER TABLE app.message_reactions OWNER TO wacrm_migrator;
ALTER TABLE app.pending_message_statuses OWNER TO wacrm_migrator;

REVOKE ALL ON app.conversations, app.messages, app.message_reactions,
  app.pending_message_statuses FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.conversations, app.messages,
  app.message_reactions TO wacrm_app, wacrm_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.pending_message_statuses TO wacrm_worker;

ALTER TABLE app.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.message_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.pending_message_statuses ENABLE ROW LEVEL SECURITY;

CREATE POLICY conversations_read ON app.conversations FOR SELECT TO wacrm_app, wacrm_worker
  USING (account_id = app.current_account_id() AND app.has_account_role('viewer'));
CREATE POLICY conversations_write ON app.conversations FOR ALL TO wacrm_app, wacrm_worker
  USING (account_id = app.current_account_id() AND app.has_account_role('agent'))
  WITH CHECK (account_id = app.current_account_id() AND app.has_account_role('agent'));
CREATE POLICY messages_read ON app.messages FOR SELECT TO wacrm_app, wacrm_worker
  USING (account_id = app.current_account_id() AND app.has_account_role('viewer'));
CREATE POLICY messages_write ON app.messages FOR ALL TO wacrm_app, wacrm_worker
  USING (account_id = app.current_account_id() AND app.has_account_role('agent'))
  WITH CHECK (account_id = app.current_account_id() AND app.has_account_role('agent'));
CREATE POLICY reactions_read ON app.message_reactions FOR SELECT TO wacrm_app, wacrm_worker
  USING (account_id = app.current_account_id() AND app.has_account_role('viewer'));
CREATE POLICY reactions_app_write ON app.message_reactions FOR ALL TO wacrm_app
  USING (account_id = app.current_account_id() AND app.has_account_role('agent')
    AND actor_type = 'agent')
  WITH CHECK (account_id = app.current_account_id() AND app.has_account_role('agent')
    AND actor_type = 'agent' AND actor_id = app.current_user_id());
CREATE POLICY reactions_worker_write ON app.message_reactions FOR ALL TO wacrm_worker
  USING (account_id = app.current_account_id() AND app.has_account_role('agent'))
  WITH CHECK (account_id = app.current_account_id() AND app.has_account_role('agent'));
CREATE POLICY pending_statuses_worker ON app.pending_message_statuses FOR ALL TO wacrm_worker
  USING (account_id = app.current_account_id() AND app.has_account_role('agent'))
  WITH CHECK (account_id = app.current_account_id() AND app.has_account_role('agent'));

CREATE OR REPLACE FUNCTION app.stamp_conversation_closed_at()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = app, pg_catalog AS $$
BEGIN
  IF NEW.status <> 'closed' THEN
    NEW.closed_at := NULL;
  ELSIF TG_OP = 'INSERT' OR OLD.status <> 'closed' THEN
    NEW.closed_at := COALESCE(NEW.closed_at, now());
  ELSE
    NEW.closed_at := COALESCE(OLD.closed_at, now());
  END IF;
  RETURN NEW;
END
$$;
ALTER FUNCTION app.stamp_conversation_closed_at() OWNER TO wacrm_migrator;
REVOKE ALL ON FUNCTION app.stamp_conversation_closed_at() FROM PUBLIC;
CREATE TRIGGER conversations_stamp_closed_at
  BEFORE INSERT OR UPDATE OF status ON app.conversations
  FOR EACH ROW EXECUTE FUNCTION app.stamp_conversation_closed_at();
CREATE TRIGGER conversations_set_updated_at
  BEFORE UPDATE ON app.conversations
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE OR REPLACE FUNCTION app.track_conversation_message_times()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = app, pg_catalog AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.sender_type = 'customer' THEN
      UPDATE app.conversations
      SET last_inbound_at = GREATEST(COALESCE(last_inbound_at, NEW.created_at), NEW.created_at)
      WHERE id = NEW.conversation_id AND account_id = NEW.account_id;
    ELSIF (NEW.sender_type = 'agent' OR NEW.ai_generated) AND NEW.status <> 'failed' THEN
      UPDATE app.conversations
      SET last_reply_at = GREATEST(COALESCE(last_reply_at, NEW.created_at), NEW.created_at)
      WHERE id = NEW.conversation_id AND account_id = NEW.account_id;
    END IF;
  ELSIF NEW.status = 'failed' AND OLD.status <> 'failed'
    AND (NEW.sender_type = 'agent' OR NEW.ai_generated) THEN
    UPDATE app.conversations
    SET last_reply_at = (
      SELECT max(m.created_at) FROM app.messages m
      WHERE m.account_id = NEW.account_id AND m.conversation_id = NEW.conversation_id
        AND (m.sender_type = 'agent' OR m.ai_generated) AND m.status <> 'failed'
    )
    WHERE id = NEW.conversation_id AND account_id = NEW.account_id;
  END IF;
  RETURN NULL;
END
$$;
ALTER FUNCTION app.track_conversation_message_times() OWNER TO wacrm_migrator;
REVOKE ALL ON FUNCTION app.track_conversation_message_times() FROM PUBLIC;
CREATE TRIGGER messages_track_conversation_times
  AFTER INSERT OR UPDATE OF status ON app.messages
  FOR EACH ROW EXECUTE FUNCTION app.track_conversation_message_times();

INSERT INTO app.schema_migrations (version)
VALUES ('0007_postgresql_inbox');
