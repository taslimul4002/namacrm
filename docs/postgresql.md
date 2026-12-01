# PostgreSQL migration

The migration is moving from Supabase to a private PostgreSQL 17 database.
Session 2 adds the database foundation and session 3 adds PostgreSQL-backed
authentication. CRM tables and application repositories remain on the existing
Supabase path until their later vertical slices are migrated.

## Database roles

Create the foundation roles by applying
[`0001_postgresql_foundation.sql`](../db/migrations/0001_postgresql_foundation.sql)
as a database administrator or a separately managed migration account:

- `wacrm_migrator` owns the `app` schema and is `NOLOGIN`.
- `wacrm_app` is the restricted runtime role.
- `wacrm_worker` is the restricted background-job role.

Apply the authentication migration after the foundation:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\migrations\0002_postgresql_authentication.sql
```

It creates the restricted `wacrm_auth` login role. Set its password through
the deployment secret manager or an interactive administrator session, then
provide a connection URL for that role as `AUTH_DATABASE_URL`. Do not give
the application `wacrm_migrator` credentials. Passwords are intentionally
not stored in SQL or command arguments. Runtime roles are not superusers,
database creators, role creators, replication roles, or RLS bypass roles.

The runtime roles must not apply migrations. Grant each new table and function
explicitly in its migration.

## Authentication setup

Configure these server-side environment variables before starting the app:

- `AUTH_DATABASE_URL`: PostgreSQL connection URL for `wacrm_auth`.
- `BETTER_AUTH_SECRET`: random secret of at least 32 characters.
- `BETTER_AUTH_URL`: canonical site origin, with no path; alternatively set
  `NEXT_PUBLIC_SITE_URL`.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM`:
  SMTP transport and sender used for emailed invitations and password resets.
  Port 465 uses implicit TLS; other ports require STARTTLS.

After applying both migrations and configuring the environment, run
`npm run auth:bootstrap` once in an interactive terminal. It prompts for the
first owner's email, account name, and a hidden password. Bootstrap is
one-time and fail-closed: if the process fails after initialization begins,
inspect the database and recover it manually rather than retrying blindly.
Public signup is disabled at the Better Auth API boundary; new accounts are
created from an email-bound, single-use admin invitation.

## Staged CRM limitation

This session migrates authentication, invitations, account membership roles,
and ownership management only. Existing CRM data and many of its API routes
still use Supabase, so PostgreSQL-authenticated users will not yet be able to
use those Supabase-backed features. Keep the existing Supabase configuration
until those later migration sessions are complete; PostgreSQL identity is
never forwarded to Supabase as an authenticated identity.

## Tenant context

`app.users.id` is the UUID identity for authentication and later foreign
keys. A request authenticates the user in the application, begins a
transaction, and calls:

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
