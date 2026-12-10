-- Better Auth delegates UUID generation to PostgreSQL for UUID-backed IDs.

ALTER TABLE app.auth_accounts ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE app.auth_sessions ALTER COLUMN id SET DEFAULT gen_random_uuid();
ALTER TABLE app.auth_verifications ALTER COLUMN id SET DEFAULT gen_random_uuid();

INSERT INTO app.schema_migrations (version)
VALUES ('0012_postgresql_auth_id_defaults')
ON CONFLICT (version) DO NOTHING;
