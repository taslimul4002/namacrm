-- Account-scoped WhatsApp credentials and registration state.
-- Apply after migrations 0001 through 0008.

CREATE TABLE app.whatsapp_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL UNIQUE REFERENCES app.accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  phone_number_id TEXT NOT NULL UNIQUE,
  waba_id TEXT,
  access_token TEXT NOT NULL,
  verify_token TEXT,
  status TEXT NOT NULL DEFAULT 'disconnected'
    CHECK (status IN ('connected', 'disconnected')),
  connected_at TIMESTAMPTZ,
  registered_at TIMESTAMPTZ,
  subscribed_apps_at TIMESTAMPTZ,
  last_registration_error TEXT,
  mirror_inbound_media BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (length(btrim(phone_number_id)) > 0)
);

CREATE INDEX whatsapp_config_registered_at_idx
  ON app.whatsapp_config (registered_at)
  WHERE registered_at IS NULL;

ALTER TABLE app.whatsapp_config OWNER TO wacrm_migrator;
ALTER TABLE app.whatsapp_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.whatsapp_config FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON app.whatsapp_config TO wacrm_app;
GRANT SELECT ON app.whatsapp_config TO wacrm_worker;

CREATE POLICY whatsapp_config_member_read ON app.whatsapp_config
  FOR SELECT TO wacrm_app
  USING (
    account_id = app.current_account_id()
    AND app.has_account_role('viewer')
  );
CREATE POLICY whatsapp_config_admin_write ON app.whatsapp_config
  FOR ALL TO wacrm_app
  USING (
    account_id = app.current_account_id()
    AND app.has_account_role('admin')
  )
  WITH CHECK (
    account_id = app.current_account_id()
    AND app.has_account_role('admin')
  );
CREATE POLICY whatsapp_config_worker_read ON app.whatsapp_config
  FOR SELECT TO wacrm_worker
  USING (account_id = app.current_account_id());

CREATE TRIGGER whatsapp_config_set_updated_at
  BEFORE UPDATE ON app.whatsapp_config
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE FUNCTION app.whatsapp_phone_number_claimed_elsewhere(p_phone_number_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
DECLARE
  v_account_id UUID := app.current_account_id();
BEGIN
  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'tenant context is required'
      USING ERRCODE = '42501';
  END IF;
  IF NOT app.has_account_role('admin') THEN
    RAISE EXCEPTION 'admin role is required'
      USING ERRCODE = '42501';
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM app.whatsapp_config
    WHERE phone_number_id = p_phone_number_id
      AND account_id <> v_account_id
  );
END
$$;

ALTER FUNCTION app.whatsapp_phone_number_claimed_elsewhere(TEXT)
  OWNER TO wacrm_migrator;
REVOKE ALL ON FUNCTION app.whatsapp_phone_number_claimed_elsewhere(TEXT)
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.whatsapp_phone_number_claimed_elsewhere(TEXT)
  TO wacrm_app;

INSERT INTO app.schema_migrations (version)
VALUES ('0009_postgresql_whatsapp_config')
ON CONFLICT (version) DO NOTHING;
