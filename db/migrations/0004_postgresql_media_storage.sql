-- Account-scoped metadata for server-owned persistent media objects.
-- Apply as wacrm_migrator (or a database administrator), never as a runtime role.

CREATE TABLE IF NOT EXISTS app.media_objects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  created_by_user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE RESTRICT,
  category TEXT NOT NULL CHECK (
    category IN ('avatar', 'chat', 'flow', 'template', 'inbound')
  ),
  source_key TEXT,
  storage_path TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  byte_size BIGINT NOT NULL CHECK (byte_size > 0 AND byte_size <= 16777216),
  CONSTRAINT media_objects_avatar_size_limit CHECK (
    category <> 'avatar' OR byte_size <= 2097152
  ),
  CONSTRAINT media_objects_source_key_size CHECK (
    source_key IS NULL OR length(source_key) <= 250
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, account_id),
  CONSTRAINT media_objects_storage_path_safe CHECK (
    storage_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  )
);

CREATE INDEX IF NOT EXISTS media_objects_account_created_idx
  ON app.media_objects (account_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS media_objects_account_source_key_idx
  ON app.media_objects (account_id, source_key)
  WHERE source_key IS NOT NULL;

ALTER TABLE app.media_objects OWNER TO wacrm_migrator;
ALTER TABLE app.media_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.media_objects FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON app.media_objects TO wacrm_app, wacrm_worker;

DROP POLICY IF EXISTS media_objects_member_read ON app.media_objects;
CREATE POLICY media_objects_member_read ON app.media_objects
  FOR SELECT TO wacrm_app, wacrm_worker
  USING (
    account_id = app.current_account_id()
    AND app.has_account_role('viewer')
  );

DROP POLICY IF EXISTS media_objects_member_insert ON app.media_objects;
CREATE POLICY media_objects_member_insert ON app.media_objects
  FOR INSERT TO wacrm_app, wacrm_worker
  WITH CHECK (
    account_id = app.current_account_id()
    AND (
      (
        category = 'avatar'
        AND created_by_user_id = app.current_user_id()
      )
      OR (
        category = 'chat'
        AND app.has_account_role('agent')
      )
      OR (
        category = 'inbound'
        AND session_user = 'wacrm_worker'
        AND app.has_account_role('agent')
      )
      OR (
        category IN ('flow', 'template')
        AND app.has_account_role('admin')
      )
    )
  );

DROP POLICY IF EXISTS media_objects_owner_delete ON app.media_objects;
CREATE POLICY media_objects_owner_delete ON app.media_objects
  FOR DELETE TO wacrm_app, wacrm_worker
  USING (
    account_id = app.current_account_id()
    AND (
      created_by_user_id = app.current_user_id()
      OR app.has_account_role('admin')
    )
  );

CREATE OR REPLACE FUNCTION app.set_worker_tenant_context(p_account_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
DECLARE
  v_owner_user_id UUID;
BEGIN
  IF session_user <> 'wacrm_worker' THEN
    RAISE EXCEPTION 'worker tenant context requires wacrm_worker'
      USING ERRCODE = '42501';
  END IF;

  SELECT owner_user_id INTO v_owner_user_id
  FROM app.accounts
  WHERE id = p_account_id;

  IF v_owner_user_id IS NULL THEN
    RAISE EXCEPTION 'account does not exist'
      USING ERRCODE = '42501';
  END IF;

  PERFORM set_config('app.user_id', v_owner_user_id::text, true);
  PERFORM set_config('app.account_id', p_account_id::text, true);
END
$$;

ALTER FUNCTION app.set_worker_tenant_context(UUID) OWNER TO wacrm_migrator;
REVOKE ALL ON FUNCTION app.set_worker_tenant_context(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.set_worker_tenant_context(UUID) TO wacrm_worker;

INSERT INTO app.schema_migrations (version)
VALUES ('0004_postgresql_media_storage')
ON CONFLICT (version) DO NOTHING;
