# PostgreSQL foundation

The migration is moving from Supabase to a private PostgreSQL 17 database.
Session 2 adds only the database foundation; CRM tables and application
repositories remain on the existing Supabase path until their later
vertical slices are migrated.

## Database roles

Create these roles by applying
[`0001_postgresql_foundation.sql`](../db/migrations/0001_postgresql_foundation.sql)
as a database administrator or a separately managed migration account:

- `wacrm_migrator` owns the `app` schema and is `NOLOGIN`.
- `wacrm_app` is the restricted runtime role.
- `wacrm_worker` is the restricted background-job role.

Set passwords through the deployment secret manager or an interactive
administrator session. Passwords are intentionally not stored in SQL or
command arguments. Neither runtime role is a superuser, database creator,
role creator, replication role, or RLS bypass role.

The runtime roles must not apply migrations. Grant each new table and function
explicitly in its migration.

## Tenant context

Session 3 must use `app.users.id` as the UUID identity for its authentication
adapter and all later foreign keys. A request authenticates the user in the
application, begins a transaction, and calls:

```sql
SELECT app.set_tenant_context($1::uuid, $2::uuid);
```

The function verifies membership before setting both values transaction-locally.
Every tenant-scoped query must run on that same checked-out connection and
transaction. Do not use a session-level `SET`, and do not accept an account ID
from the browser as authorization.

## Isolation test

With `psql` connected as an administrator to an isolated fresh database:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\tests\tenant-isolation.sql
```

The test checks cross-tenant reads, transaction-local context reset on a reused
connection, membership validation in the `SECURITY DEFINER` setter, and runtime
role restrictions. It inserts only fixed `.test` fixture rows and must not be
run against a shared or production database.

The `vector` extension is required by the foundation migration. If the target
PostgreSQL installation cannot create it, stop and install a pgvector-enabled
PostgreSQL image/package rather than silently disabling semantic-search support.
