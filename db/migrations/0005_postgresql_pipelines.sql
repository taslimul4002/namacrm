-- Account-scoped pipelines. Apply after 0003 and 0004 as the migration owner.
CREATE TABLE IF NOT EXISTS app.pipelines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(btrim(name)) > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, account_id)
);

CREATE TABLE IF NOT EXISTS app.pipeline_stages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  pipeline_id UUID NOT NULL,
  name TEXT NOT NULL CHECK (length(btrim(name)) > 0),
  position INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#3b82f6',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, pipeline_id, account_id),
  FOREIGN KEY (pipeline_id, account_id)
    REFERENCES app.pipelines(id, account_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS pipeline_stages_account_pipeline_position_idx
  ON app.pipeline_stages(account_id, pipeline_id, position);

CREATE TABLE IF NOT EXISTS app.deals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES app.accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES app.users(id) ON DELETE CASCADE,
  pipeline_id UUID NOT NULL,
  stage_id UUID NOT NULL,
  contact_id UUID,
  assigned_to UUID,
  title TEXT NOT NULL CHECK (length(btrim(title)) > 0),
  value NUMERIC NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  notes TEXT,
  expected_close_date DATE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'won', 'lost')),
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (pipeline_id, account_id)
    REFERENCES app.pipelines(id, account_id) ON DELETE CASCADE,
  FOREIGN KEY (stage_id, pipeline_id, account_id)
    REFERENCES app.pipeline_stages(id, pipeline_id, account_id),
  FOREIGN KEY (contact_id, account_id)
    REFERENCES app.contacts(id, account_id) ON DELETE SET NULL (contact_id),
  FOREIGN KEY (account_id, assigned_to)
    REFERENCES app.account_memberships(account_id, user_id)
    ON DELETE SET NULL (assigned_to)
);
CREATE INDEX IF NOT EXISTS deals_account_pipeline_idx
  ON app.deals(account_id, pipeline_id, created_at DESC);
CREATE INDEX IF NOT EXISTS deals_account_contact_idx
  ON app.deals(account_id, contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS deals_account_stage_idx
  ON app.deals(account_id, stage_id);
CREATE INDEX IF NOT EXISTS deals_account_closed_idx
  ON app.deals(account_id, closed_at) WHERE closed_at IS NOT NULL;

CREATE OR REPLACE FUNCTION app.stamp_deal_closed_at()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = app, pg_catalog AS $$
BEGIN
  IF NEW.status NOT IN ('won', 'lost') THEN
    NEW.closed_at := NULL;
  ELSIF TG_OP = 'INSERT' THEN
    NEW.closed_at := COALESCE(NEW.closed_at, now());
  ELSIF OLD.status IS DISTINCT FROM NEW.status THEN
    NEW.closed_at := now();
  ELSE
    NEW.closed_at := COALESCE(OLD.closed_at, now());
  END IF;
  RETURN NEW;
END
$$;
ALTER FUNCTION app.stamp_deal_closed_at() OWNER TO wacrm_migrator;
REVOKE ALL ON FUNCTION app.stamp_deal_closed_at() FROM PUBLIC;
DROP TRIGGER IF EXISTS deals_stamp_closed_at ON app.deals;
CREATE TRIGGER deals_stamp_closed_at BEFORE INSERT OR UPDATE OF status ON app.deals
  FOR EACH ROW EXECUTE FUNCTION app.stamp_deal_closed_at();
DROP TRIGGER IF EXISTS deals_set_updated_at ON app.deals;
CREATE TRIGGER deals_set_updated_at BEFORE UPDATE ON app.deals
  FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

DO $$
DECLARE
  v_table TEXT;
  v_role app.account_role;
  v_policy TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['pipelines', 'pipeline_stages', 'deals'] LOOP
    v_role := CASE WHEN v_table = 'deals' THEN 'agent' ELSE 'admin' END;
    EXECUTE format('ALTER TABLE app.%I OWNER TO wacrm_migrator', v_table);
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('REVOKE ALL ON app.%I FROM PUBLIC', v_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO wacrm_app, wacrm_worker', v_table);
    FOR v_policy IN SELECT policyname FROM pg_policies
      WHERE schemaname = 'app' AND tablename = v_table LOOP
      EXECUTE format('DROP POLICY %I ON app.%I', v_policy, v_table);
    END LOOP;
    EXECUTE format('CREATE POLICY tenant_read ON app.%I FOR SELECT TO wacrm_app, wacrm_worker USING (account_id = app.current_account_id())', v_table);
    EXECUTE format('CREATE POLICY tenant_insert ON app.%I FOR INSERT TO wacrm_app, wacrm_worker WITH CHECK (account_id = app.current_account_id() AND app.has_account_role(%L))', v_table, v_role);
    EXECUTE format('CREATE POLICY tenant_update ON app.%I FOR UPDATE TO wacrm_app, wacrm_worker USING (account_id = app.current_account_id() AND app.has_account_role(%L)) WITH CHECK (account_id = app.current_account_id() AND app.has_account_role(%L))', v_table, v_role, v_role);
    EXECUTE format('CREATE POLICY tenant_delete ON app.%I FOR DELETE TO wacrm_app, wacrm_worker USING (account_id = app.current_account_id() AND app.has_account_role(%L))', v_table, v_role);
  END LOOP;
END
$$;

INSERT INTO app.schema_migrations(version) VALUES ('0005_postgresql_pipelines')
ON CONFLICT (version) DO NOTHING;
