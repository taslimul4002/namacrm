# PostgreSQL migration

The migration is moving from Supabase to a private PostgreSQL 17 database.
Session 2 adds the database foundation, session 3 adds PostgreSQL-backed
authentication, and session 4 stages PostgreSQL APIs for CRM data. This is
not yet a complete data cutover: existing records and several background or
Meta integration paths still use Supabase.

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

Apply the contacts migration after authentication:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\migrations\0003_postgresql_contacts.sql
```

It creates the restricted `wacrm_auth` login role. Set its password through
the deployment secret manager or an interactive administrator session, then
provide a connection URL for that role as `AUTH_DATABASE_URL`. Do not give
the application `wacrm_migrator` credentials. Passwords are intentionally
not stored in SQL or command arguments. Runtime roles are not superusers,
database creators, role creators, replication roles, or RLS bypass roles.

The runtime roles must not apply migrations. Grant each new table and function
explicitly in its migration.
Set the runtime role passwords through an interactive administrator session
or the deployment secret manager; do not put them in migration files or
command arguments. For Laragon, use `\password wacrm_app` and
`\password wacrm_auth` in an administrator `psql` session, then use each
role's connection URL in `.env.local`.

## Authentication setup

Configure these server-side environment variables before starting the app:

- `AUTH_DATABASE_URL`: PostgreSQL connection URL for `wacrm_auth`.
- `APP_DATABASE_URL`: PostgreSQL connection URL for `wacrm_app`; required by
  the CRM APIs. The application opens a transaction and establishes its
  verified tenant context on the same connection for every request.
- `WORKER_DATABASE_URL`: PostgreSQL connection URL for `wacrm_worker`; used
  only by trusted server-side webhook/media jobs. It is not exposed to browser
  code. The worker context function derives the account owner from PostgreSQL.
- `MEDIA_STORAGE_ROOT`: absolute persistent directory outside the application
  directory. Docker Compose stores files in its `wacrm_media` named volume at
  `/var/lib/wacrm/media`; local development must configure a separate absolute
  path. Back up this directory together with PostgreSQL metadata.
- `STORAGE_SIGNING_SECRET`: at least 32 random bytes used for short-lived,
  account-scoped Meta media URLs. Keep it separate from source code and rotate
  it only with awareness that outstanding links immediately stop working.
- `BETTER_AUTH_SECRET`: random secret of at least 32 characters.
- `BETTER_AUTH_URL`: canonical site origin, with no path; alternatively set
  `NEXT_PUBLIC_SITE_URL`.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM`:
  SMTP transport and sender used for emailed invitations and password resets.
  Port 465 uses implicit TLS; other ports require STARTTLS.

Apply the media metadata migration after contacts:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\migrations\0004_postgresql_media_storage.sql
```

The pipeline schema follows the media migration:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\migrations\0005_postgresql_pipelines.sql
```

This creates separate PostgreSQL pipeline, stage, and deal tables with
account-scoped foreign keys and role-gated RLS. The pipeline UI uses these
tables through authenticated APIs; admins manage pipelines and stages, while
agents can manage deals. Default stages are created atomically for an empty
account by an admin. This migration does **not** copy existing Supabase records.
Legacy automation dispatch and non-pipeline dashboard metrics still depend on
Supabase. Do not treat this as a complete data migration until those
dependencies and existing records are migrated.

The dashboard combines PostgreSQL pipeline API results with the transitional
Supabase RPC `dashboard_overview_without_pipeline` for other metrics. Apply
`supabase/migrations/061_dashboard_without_pipeline.sql` after legacy migration
060 before using this version of the dashboard; there is no fallback to the
old RPC, which reads legacy pipeline tables. The transitional RPC still requires
an authenticated Supabase session for the same account. Better Auth does not
provide one, so non-pipeline dashboard metrics cannot work with a
PostgreSQL-only session until the remaining dashboard data is migrated.

After applying the pipeline migration, apply the account-preferences migration:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\migrations\0006_postgresql_account_settings.sql
```

After applying the required migrations and configuring the environment, run
`npm run auth:bootstrap` once in an interactive terminal. It prompts for the
first owner's email, account name, and a hidden password. Bootstrap is
one-time and fail-closed: if the process fails after initialization begins,
inspect the database and recover it manually rather than retrying blindly.
Public signup is disabled at the Better Auth API boundary; new accounts are
created from an email-bound, single-use admin invitation.

## Staged CRM limitation

The contacts list, detail, CSV import, notes, custom fields and tag management
use PostgreSQL-backed APIs after migration 0003 and `APP_DATABASE_URL` are
configured. Viewer access is read-only, agents may edit contacts and their
values, and admins manage tag and field definitions. Note deletion is limited
to the author or an admin. Import automatically creates missing tags only for
admins; agents can assign existing tags. Other parts of the CRM still use
legacy data paths. PostgreSQL tag additions do not
dispatch the legacy Supabase-backed tag automation engine; that integration
requires the automation migration. Keep the Supabase configuration until all
dependent features are migrated; PostgreSQL identity is never forwarded to
Supabase as an authenticated identity. Account preferences use migration 0006.
WhatsApp configuration moves to PostgreSQL in migration 0009 below; existing
settings are not copied. Message-template settings and Meta webhook processing
remain on the legacy path. The PostgreSQL CRM migrations create new tables and
APIs; they do not import existing contacts, conversations, messages, deals, or
notification history.

Migration `0007_postgresql_inbox.sql` and the inbox UI are **not a complete
cutover**: live updates use authenticated SSE with PostgreSQL
`LISTEN`/`NOTIFY` invalidations; clients refetch authorized PostgreSQL snapshots.
Inbox sends and business reactions persist there too. Existing conversations
and messages are not imported, and inbound webhook processing still writes
the legacy tables. Inbound messages and customer reactions therefore do not
appear in the PostgreSQL inbox. Webhook delivery statuses currently update
both stores; PostgreSQL parks statuses that arrive before a sent row exists.
Do not deploy this partial slice as a working inbox until data import and
inbound writers are migrated together.
WhatsApp configuration is now stored in PostgreSQL by the settings endpoint
and read by the PostgreSQL inbox send path. Migration 0009 does not copy
existing WhatsApp settings; re-enter credentials in Settings after applying
the migration. Message templates and inbound webhook, flow, automation, and AI
processing still use Supabase. In particular, account IDs must be migrated
consistently and the legacy automation dependencies need a coordinated
cutover. Worker credentials are required for status reconciliation. A
PostgreSQL status failure is logged but does not stop existing broadcast and
legacy status handling; webhook acknowledgement precedes processing.
`app.conversations.account_id` identifies the tenant,
`user_id` is the recorded creating/system user and `assigned_agent_id`
references an account member. Conversation and message reads and conversation
updates use PostgreSQL APIs. SSE payloads contain only table, operation,
record ID, and conversation ID; server-side filtering limits them to the
authenticated account and notification recipient. SSE reconnects trigger a
fresh authorized snapshot, and subscriptions are periodically reauthenticated.
The staged assignment
mutation is `PATCH /api/crm/inbox/conversations/[id]` with
`{ "assigned_agent_id": <uuid or null> }`; it requires agent access and
validates membership.
After the preceding migrations, the schema can be staged with
`psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\migrations\0007_postgresql_inbox.sql`.
On an isolated database, run
`psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\tests\inbox-isolation.sql`
to check the inbox tenant, role and membership constraints.

Apply the notifications migration after the inbox schema:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\migrations\0008_postgresql_notifications.sql
```

Conversation assignments create account- and recipient-scoped PostgreSQL
notifications. The notification page and unread badge use authenticated APIs
and refresh from the live invalidation stream. Inbound webhook messages and
customer reactions still write to Supabase; webhook delivery statuses update
both stores. Existing conversations, messages, and notification history are
not imported.

Apply the WhatsApp configuration migration after notifications:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\migrations\0009_postgresql_whatsapp_config.sql
```

The WhatsApp config table is account-scoped, readable by account members, and
mutable only by admins. Background workers can read configuration only inside
their established tenant context. The cross-account phone-number check is a
restricted admin-only function, and a unique constraint remains the race-safe
backstop. The config route encrypts tokens before storing and never returns
them in its response. The WhatsApp settings screen, media-retention toggle,
and registration diagnostics use authenticated PostgreSQL APIs. The existing
message templates and Meta webhook are not migrated: the webhook still reads
Supabase configuration and writes inbound messages to Supabase, so a number
configured only in PostgreSQL cannot receive messages in the PostgreSQL inbox.
Do not connect a live number or treat a successful Meta registration check as
proof that inbound delivery works until webhook ingestion and its downstream
dependencies are migrated.

Apply the live updates migration after the WhatsApp configuration migration:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\migrations\0010_postgresql_live_updates.sql
```

Apply the quick replies migration after live updates:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\migrations\0011_postgresql_quick_replies.sql
```

Quick replies use PostgreSQL rather than Supabase. Account members can read
them; agents and admins can create, edit, and delete them. Existing Supabase
quick replies are not imported.

Apply the authentication ID defaults migration after quick replies:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\migrations\0012_postgresql_auth_id_defaults.sql
```

Better Auth relies on PostgreSQL to generate UUIDs for authentication accounts,
sessions, and verification records. This migration adds the required defaults.

The migration adds account-scoped PostgreSQL presence and transaction-committed
invalidation triggers for messages, conversations, reactions, notifications,
and presence. One shared listener connection per application process consumes
the notifications; authenticated SSE subscribers receive no row content, and
the browser refetches state from tenant-authorized APIs. The stream disables
proxy buffering, sends keepalives, and forces a refetch after either SSE or
database-listener reconnection. These triggers only cover PostgreSQL writes:
they do not bridge the still-legacy webhook writers noted above. Apply the
migration before enabling the PostgreSQL presence APIs.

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

## Persistent media storage

The media API writes files under `MEDIA_STORAGE_ROOT/<account-uuid>/<object-uuid>`
and stores only the generated relative path, account, uploader, category, MIME
type, original display name, size, and an opaque UUID in PostgreSQL. User
filenames never become filesystem paths. Reads require authenticated account
membership; deletion is limited to the uploader or an account admin. Responses
stream with byte-range support, safe content headers, `nosniff`, and private
no-store caching.

Durable references use `wacrm-media://<object-uuid>`. They are not public URLs
and must remain the value stored in message/template/flow data. Browser
rendering resolves the reference through the authenticated `/api/media/objects`
route. WhatsApp sends generate a five-minute signed URL from the verified
account and object ID at send time; the signed endpoint verifies its signature,
expiry, and current object metadata. Deleting the object revokes outstanding
links. Caller-supplied public template URLs continue through the existing SSRF
guard and are never treated as internal objects.

The migration requires a `wacrm_worker` URL for webhook mirroring. The worker
function sets transaction-local account context only after deriving the account
owner from PostgreSQL. Inbound webhook mirroring remains best-effort so a
storage outage does not make Meta retry all downstream message processing;
the existing authenticated Meta proxy remains the fallback until its media
retention expires.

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

The media isolation test checks account-scoped reads and role-gated media
creation after migrations 0001–0004:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\tests\media-storage-isolation.sql
```

Then verify the worker-only context and inbound-media policy using the actual
`wacrm_worker` login URL (not `SET ROLE` from an administrator):

```powershell
psql "$env:WORKER_DATABASE_URL" -v ON_ERROR_STOP=1 -f db\tests\media-storage-worker-isolation.sql
```

The account-settings test checks account isolation and admin-only updates
after migration 0006:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\tests\account-settings-isolation.sql
```

The pipeline isolation test covers tenant reads, role permissions, relationship
constraints, status timestamps, and deletion behavior after migrations 0001–0005:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\tests\pipelines-isolation.sql
```

The notifications isolation test checks assignment creation, recipient-only
reads and updates, and account scoping after migrations 0001–0008:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\tests\notifications-isolation.sql
```

The WhatsApp config isolation test covers cross-account reads, role-gated
updates, admin-only number ownership checks, duplicate phone-number prevention,
and worker tenant scoping after migration 0009:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\tests\whatsapp-config-isolation.sql
```

The live updates isolation test checks account-scoped presence reads and writes
and confirms the invalidation triggers are installed after migration 0010:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\tests\live-updates-isolation.sql
```

The quick replies isolation test checks account isolation, viewer write
restrictions, agent access, and author identity after migration 0011:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\tests\quick-replies-isolation.sql
```

The authentication ID test checks that the restricted auth role can create
records without explicitly providing UUIDs after migration 0012:

```powershell
psql "$env:DATABASE_URL" -v ON_ERROR_STOP=1 -f db\tests\auth-id-defaults.sql
```
