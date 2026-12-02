-- Account-scoped CRM contacts foundation.
-- Apply as wacrm_migrator (or a database administrator), never as a runtime role.

CREATE OR REPLACE FUNCTION app.has_account_role(p_min_role app.account_role)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = app, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM app.account_memberships AS m
    WHERE m.user_id = app.current_user_id()
      AND m.account_id = app.current_account_id()
      AND CASE m.role
        WHEN 'owner' THEN 4
        WHEN 'admin' THEN 3
        WHEN 'agent' THEN 2
        WHEN 'viewer' THEN 1
      END >= CASE p_min_role
        WHEN 'owner' THEN 4
        WHEN 'admin' THEN 3
        WHEN 'agent' THEN 2
        WHEN 'viewer' THEN 1
      END
  )
$$;

ALTER FUNCTION app.has_account_role(app.account_role) OWNER TO wacrm_migrator;
REVOKE ALL ON FUNCTION app.has_account_role(app.account_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.has_account_role(app.account_role)
  TO wacrm_app, wacrm_worker;

CREATE TABLE IF NOT EXISTS app.contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  phone_normalized TEXT GENERATED ALWAYS AS
    (regexp_replace(phone, '\D', '', 'g')) STORED,
  wa_user_id TEXT,
  wa_parent_user_id TEXT,
  wa_username TEXT,
  name TEXT,
  email TEXT,
  company TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, account_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS contacts_account_phone_normalized_idx
  ON app.contacts (account_id, phone_normalized)
  WHERE phone_normalized <> '';
CREATE UNIQUE INDEX IF NOT EXISTS contacts_account_wa_user_id_idx
  ON app.contacts (account_id, wa_user_id)
  WHERE wa_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS contacts_account_created_at_idx
  ON app.contacts (account_id, created_at DESC, id);

CREATE TABLE IF NOT EXISTS app.tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#3b82f6',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, account_id),
  UNIQUE (account_id, name)
);
CREATE INDEX IF NOT EXISTS tags_account_name_idx ON app.tags (account_id, name);

CREATE TABLE IF NOT EXISTS app.contact_tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL,
  tag_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contact_id, tag_id),
  FOREIGN KEY (contact_id, account_id)
    REFERENCES app.contacts(id, account_id) ON DELETE CASCADE,
  FOREIGN KEY (tag_id, account_id)
    REFERENCES app.tags(id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS contact_tags_account_tag_idx
  ON app.contact_tags (account_id, tag_id, contact_id);

CREATE TABLE IF NOT EXISTS app.custom_fields (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  field_name TEXT NOT NULL,
  field_type TEXT NOT NULL DEFAULT 'text',
  field_options JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, account_id),
  UNIQUE (account_id, field_name)
);

CREATE TABLE IF NOT EXISTS app.contact_custom_values (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL,
  custom_field_id UUID NOT NULL,
  value TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contact_id, custom_field_id),
  FOREIGN KEY (contact_id, account_id)
    REFERENCES app.contacts(id, account_id) ON DELETE CASCADE,
  FOREIGN KEY (custom_field_id, account_id)
    REFERENCES app.custom_fields(id, account_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app.contact_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL,
  user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  note_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (contact_id, account_id)
    REFERENCES app.contacts(id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS contact_notes_account_contact_created_idx
  ON app.contact_notes (account_id, contact_id, created_at DESC);

CREATE OR REPLACE FUNCTION app.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = app, pg_catalog
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END
$$;
ALTER FUNCTION app.set_updated_at() OWNER TO wacrm_migrator;
REVOKE ALL ON FUNCTION app.set_updated_at() FROM PUBLIC;

DO $$
DECLARE
  v_table TEXT;
  v_policy TEXT;
  v_tables TEXT[] := ARRAY[
    'contacts', 'tags', 'contact_tags', 'custom_fields',
    'contact_custom_values', 'contact_notes'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    FOR v_policy IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'app' AND tablename = v_table
    LOOP
      EXECUTE format('DROP POLICY %I ON app.%I', v_policy, v_table);
    END LOOP;

    EXECUTE format('ALTER TABLE app.%I OWNER TO wacrm_migrator', v_table);
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL ON app.%I FROM PUBLIC', v_table);
    EXECUTE format(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO wacrm_app',
      v_table
    );
    EXECUTE format(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO wacrm_worker',
      v_table
    );
    EXECUTE format(
      'CREATE POLICY %I ON app.%I FOR SELECT TO wacrm_app, wacrm_worker ' ||
      'USING (account_id = app.current_account_id())',
      v_table || '_tenant_select', v_table
    );
  END LOOP;
END
$$;

DROP TRIGGER IF EXISTS contacts_set_updated_at ON app.contacts;
CREATE TRIGGER contacts_set_updated_at
  BEFORE UPDATE ON app.contacts
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DROP POLICY IF EXISTS contacts_agent_write ON app.contacts;
CREATE POLICY contacts_agent_write ON app.contacts
  FOR ALL TO wacrm_app, wacrm_worker
  USING (
    account_id = app.current_account_id()
    AND app.has_account_role('agent')
  )
  WITH CHECK (
    account_id = app.current_account_id()
    AND app.has_account_role('agent')
  );

DROP POLICY IF EXISTS tags_admin_write ON app.tags;
CREATE POLICY tags_admin_write ON app.tags
  FOR INSERT TO wacrm_app, wacrm_worker
  WITH CHECK (
    account_id = app.current_account_id()
    AND app.has_account_role('admin')
  );
CREATE POLICY tags_admin_update ON app.tags
  FOR UPDATE TO wacrm_app, wacrm_worker
  USING (
    account_id = app.current_account_id()
    AND app.has_account_role('admin')
  )
  WITH CHECK (
    account_id = app.current_account_id()
    AND app.has_account_role('admin')
  );
CREATE POLICY tags_admin_delete ON app.tags
  FOR DELETE TO wacrm_app, wacrm_worker
  USING (
    account_id = app.current_account_id()
    AND app.has_account_role('admin')
  );

DROP POLICY IF EXISTS contact_tags_agent_write ON app.contact_tags;
CREATE POLICY contact_tags_agent_write ON app.contact_tags
  FOR INSERT TO wacrm_app, wacrm_worker
  WITH CHECK (
    account_id = app.current_account_id()
    AND app.has_account_role('agent')
  );
CREATE POLICY contact_tags_agent_delete ON app.contact_tags
  FOR DELETE TO wacrm_app, wacrm_worker
  USING (
    account_id = app.current_account_id()
    AND app.has_account_role('agent')
  );

DROP POLICY IF EXISTS custom_fields_admin_write ON app.custom_fields;
CREATE POLICY custom_fields_admin_write ON app.custom_fields
  FOR INSERT TO wacrm_app, wacrm_worker
  WITH CHECK (
    account_id = app.current_account_id()
    AND app.has_account_role('admin')
  );
CREATE POLICY custom_fields_admin_update ON app.custom_fields
  FOR UPDATE TO wacrm_app, wacrm_worker
  USING (
    account_id = app.current_account_id()
    AND app.has_account_role('admin')
  )
  WITH CHECK (
    account_id = app.current_account_id()
    AND app.has_account_role('admin')
  );
CREATE POLICY custom_fields_admin_delete ON app.custom_fields
  FOR DELETE TO wacrm_app, wacrm_worker
  USING (
    account_id = app.current_account_id()
    AND app.has_account_role('admin')
  );

DROP POLICY IF EXISTS contact_custom_values_agent_write ON app.contact_custom_values;
CREATE POLICY contact_custom_values_agent_write ON app.contact_custom_values
  FOR INSERT TO wacrm_app, wacrm_worker
  WITH CHECK (
    account_id = app.current_account_id()
    AND app.has_account_role('agent')
  );
CREATE POLICY contact_custom_values_agent_update ON app.contact_custom_values
  FOR UPDATE TO wacrm_app, wacrm_worker
  USING (
    account_id = app.current_account_id()
    AND app.has_account_role('agent')
  )
  WITH CHECK (
    account_id = app.current_account_id()
    AND app.has_account_role('agent')
  );
CREATE POLICY contact_custom_values_agent_delete ON app.contact_custom_values
  FOR DELETE TO wacrm_app, wacrm_worker
  USING (
    account_id = app.current_account_id()
    AND app.has_account_role('agent')
  );

DROP POLICY IF EXISTS contact_notes_agent_insert ON app.contact_notes;
CREATE POLICY contact_notes_agent_insert ON app.contact_notes
  FOR INSERT TO wacrm_app, wacrm_worker
  WITH CHECK (
    account_id = app.current_account_id()
    AND user_id = app.current_user_id()
    AND app.has_account_role('agent')
  );
CREATE POLICY contact_notes_author_delete ON app.contact_notes
  FOR DELETE TO wacrm_app, wacrm_worker
  USING (
    account_id = app.current_account_id()
    AND (user_id = app.current_user_id() OR app.has_account_role('admin'))
  );

INSERT INTO app.schema_migrations (version)
VALUES ('0003_postgresql_contacts')
ON CONFLICT (version) DO NOTHING;
