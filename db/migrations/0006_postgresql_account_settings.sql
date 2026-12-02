-- Account preferences used by the CRM settings UI.
-- Apply as wacrm_migrator (or a database administrator), never as a runtime role.

ALTER TABLE app.accounts
  ADD COLUMN IF NOT EXISTS default_currency TEXT NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS reply_target_minutes INTEGER NOT NULL DEFAULT 5;

ALTER TABLE app.accounts
  DROP CONSTRAINT IF EXISTS accounts_default_currency_format,
  ADD CONSTRAINT accounts_default_currency_format
    CHECK (default_currency ~ '^[A-Z]{3}$'),
  DROP CONSTRAINT IF EXISTS accounts_reply_target_minutes_range,
  ADD CONSTRAINT accounts_reply_target_minutes_range
    CHECK (reply_target_minutes BETWEEN 1 AND 1440);

DROP TRIGGER IF EXISTS accounts_set_updated_at ON app.accounts;
CREATE TRIGGER accounts_set_updated_at
  BEFORE UPDATE ON app.accounts
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP POLICY IF EXISTS accounts_admin_update ON app.accounts;
CREATE POLICY accounts_admin_update ON app.accounts
  FOR UPDATE TO wacrm_app
  USING (
    id = app.current_account_id()
    AND app.has_account_role('admin')
  )
  WITH CHECK (
    id = app.current_account_id()
    AND app.has_account_role('admin')
  );

GRANT UPDATE (name, default_currency, reply_target_minutes)
  ON app.accounts TO wacrm_app;

CREATE OR REPLACE FUNCTION app.auth_account_context_with_settings(p_user_id UUID)
RETURNS TABLE (
  account_id UUID,
  account_name TEXT,
  account_role app.account_role,
  default_currency TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
  SELECT a.id, a.name, m.role, a.default_currency
  FROM app.account_memberships AS m
  JOIN app.accounts AS a ON a.id = m.account_id
  WHERE m.user_id = p_user_id
$$;

ALTER FUNCTION app.auth_account_context_with_settings(UUID)
  OWNER TO wacrm_migrator;
REVOKE ALL ON FUNCTION app.auth_account_context_with_settings(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.auth_account_context_with_settings(UUID)
  TO wacrm_auth;

INSERT INTO app.schema_migrations (version)
VALUES ('0006_postgresql_account_settings')
ON CONFLICT (version) DO NOTHING;
