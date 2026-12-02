import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { getAuth } from "./server";
import { hasMinRole, isAccountRole, type AccountRole } from "./roles";
import { getT } from "@/lib/i18n/translate";
import { getAuthPool } from "@/lib/postgres/auth-pool";

const t = getT("LibErrors.auth");

export class UnauthorizedError extends Error {
  readonly status = 401 as const;

  constructor(message = t("unauthorized")) {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends Error {
  readonly status = 403 as const;

  constructor(message = t("forbidden")) {
    super(message);
    this.name = "ForbiddenError";
  }
}

export function toErrorResponse(err: unknown): NextResponse {
  if (err instanceof UnauthorizedError || err instanceof ForbiddenError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  console.error("[toErrorResponse] uncategorized error:", err);
  return NextResponse.json({ error: t("internal") }, { status: 500 });
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  image: string | null;
  created_at: string;
}

export interface AccountContext {
  /**
   * Anonymous Supabase client retained only for unmigrated legacy callers.
   * Never attach the PostgreSQL identity to Supabase or use it for auth.
   */
  supabase: SupabaseClient;
  user: AuthenticatedUser;
  userId: string;
  accountId: string;
  role: AccountRole;
  account: { id: string; name: string; default_currency: string };
}

export type PostgresAccountContext = Omit<AccountContext, "supabase">;

interface AccountContextRow {
  account_id: string;
  account_name: string;
  account_role: string;
  default_currency: string | null;
}

export async function getCurrentUser(
  requestHeaders?: Headers,
): Promise<AuthenticatedUser> {
  const session = await getAuth().api.getSession({
    headers: requestHeaders ?? (await headers()),
  });
  if (!session?.user) throw new UnauthorizedError();

  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    image: session.user.image ?? null,
    created_at: session.user.createdAt.toISOString(),
  };
}

function createLegacyAnonymousClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("Supabase settings are required until CRM data is migrated");
  }

  return createSupabaseClient(url, key, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}

export async function getCurrentPostgresAccount(
  requestHeaders?: Headers,
): Promise<PostgresAccountContext> {
  const user = await getCurrentUser(requestHeaders);
  const { rows } = await getAuthPool().query<AccountContextRow>(
    "SELECT * FROM app.auth_account_context_with_settings($1::uuid)",
    [user.id],
  );
  const row = rows[0];

  if (!row || !row.account_id || !row.account_name) {
    throw new ForbiddenError(t("notLinked"));
  }
  if (!isAccountRole(row.account_role)) {
    throw new ForbiddenError(`Unknown account role: ${row.account_role}`);
  }

  return {
    user,
    userId: user.id,
    accountId: row.account_id,
    role: row.account_role,
    account: {
      id: row.account_id,
      name: row.account_name,
      default_currency: row.default_currency ?? "USD",
    },
  };
}

export async function getCurrentAccount(): Promise<AccountContext> {
  const context = await getCurrentPostgresAccount();
  return {
    ...context,
    supabase: createLegacyAnonymousClient(),
  };
}

export async function requirePostgresRole(
  min: AccountRole,
  requestHeaders?: Headers,
): Promise<PostgresAccountContext> {
  const ctx = await getCurrentPostgresAccount(requestHeaders);
  if (!hasMinRole(ctx.role, min)) {
    throw new ForbiddenError(
      t("requiresRole", { min: t(`roleNames.${min}`) }),
    );
  }
  return ctx;
}

export async function requireRole(min: AccountRole): Promise<AccountContext> {
  const ctx = await getCurrentAccount();
  if (!hasMinRole(ctx.role, min)) {
    throw new ForbiddenError(
      t("requiresRole", { min: t(`roleNames.${min}`) }),
    );
  }
  return ctx;
}
