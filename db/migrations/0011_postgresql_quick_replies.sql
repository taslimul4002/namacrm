-- Account-shared quick replies, readable by members and writable by agents.

CREATE TABLE app.quick_replies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'interactive')),
  content_text TEXT,
  interactive_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT quick_replies_content_matches_kind CHECK (
    (kind = 'text' AND content_text IS NOT NULL AND btrim(content_text) <> '')
    OR (kind = 'interactive' AND interactive_payload IS NOT NULL)
  )
);

CREATE INDEX quick_replies_account_created_idx
  ON app.quick_replies (account_id, created_at DESC, id);

ALTER TABLE app.quick_replies OWNER TO wacrm_migrator;
ALTER TABLE app.quick_replies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.quick_replies FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON app.quick_replies TO wacrm_app;
GRANT UPDATE (title, kind, content_text, interactive_payload)
  ON app.quick_replies TO wacrm_app;

CREATE POLICY quick_replies_tenant_select ON app.quick_replies
  FOR SELECT TO wacrm_app
  USING (account_id = app.current_account_id());
CREATE POLICY quick_replies_agent_insert ON app.quick_replies
  FOR INSERT TO wacrm_app
  WITH CHECK (
    account_id = app.current_account_id()
    AND user_id = app.current_user_id()
    AND app.has_account_role('agent')
  );
CREATE POLICY quick_replies_agent_update ON app.quick_replies
  FOR UPDATE TO wacrm_app
  USING (account_id = app.current_account_id() AND app.has_account_role('agent'))
  WITH CHECK (account_id = app.current_account_id() AND app.has_account_role('agent'));
CREATE POLICY quick_replies_agent_delete ON app.quick_replies
  FOR DELETE TO wacrm_app
  USING (account_id = app.current_account_id() AND app.has_account_role('agent'));

CREATE TRIGGER quick_replies_set_updated_at
  BEFORE UPDATE ON app.quick_replies
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

INSERT INTO app.schema_migrations (version)
VALUES ('0011_postgresql_quick_replies')
ON CONFLICT (version) DO NOTHING;
