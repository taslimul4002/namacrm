// ============================================================
// /api/account/members/[userId]
//
//   PATCH  — change a member's role.   Admin+.
//   DELETE — remove a member.          Admin+.
//
// Both delegate to SECURITY DEFINER functions from migration 0002:
//   - set_account_member_role(p_caller_id, p_target_user_id, p_new_role)
//   - remove_account_member(p_caller_id, p_target_user_id)
//
// The RPCs do the *real* authorisation work — caller must be
// admin+, target must be in caller's account, target can't be the
// owner, can't be self. The TS layer here only forwards the call
// and maps Postgres SQLSTATEs back to HTTP statuses.
// ============================================================

import { NextResponse } from "next/server";

import { requirePostgresRole, toErrorResponse } from "@/lib/auth/account";
import { hasTrustedRequestOrigin } from "@/lib/auth/origin";
import { isAccountRole } from "@/lib/auth/roles";
import { getAuthPool } from "@/lib/postgres/auth-pool";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

// Map known SQLSTATEs from the RPCs (see migration 018) onto HTTP
// statuses. The `error.code` field is the SQLSTATE; the `message`
// is the human-readable RAISE message we put in the migration.
function databaseErrorResponse(error: unknown): NextResponse {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? error.code
      : undefined;
  const message = error instanceof Error ? error.message : "";
  if (code === "42501") {
    return NextResponse.json({ error: message }, { status: 403 });
  }
  if (code === "22023" || code === "22P02") {
    return NextResponse.json({ error: message || t("account.members.updateFailed") }, { status: 400 });
  }
  console.error("[members route] database error:", {
    name: error instanceof Error ? error.name : "UnknownError",
    code,
  });
  return NextResponse.json(
    { error: t('account.members.updateFailed') },
    { status: 500 },
  );
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    if (!hasTrustedRequestOrigin(request)) {
      return NextResponse.json({ error: t("common.forbidden") }, { status: 403 });
    }
    const ctx = await requirePostgresRole("admin");

    const limit = checkRateLimit(
      `admin:memberRole:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { userId } = await params;

    const body = (await request.json().catch(() => null)) as
      | { role?: unknown }
      | null;
    const role = body?.role;

    if (!isAccountRole(role)) {
      return NextResponse.json(
        { error: t('account.members.roleInvalid') },
        { status: 400 },
      );
    }

    // The RPC blocks promotion to / demotion from owner, but
    // surface the friendlier 400 before crossing the wire too.
    if (role === "owner") {
      return NextResponse.json(
        {
          error:
            t('account.members.useTransferOwnership'),
        },
        { status: 400 },
      );
    }

    try {
      await getAuthPool().query(
        "SELECT app.set_account_member_role($1::uuid, $2::uuid, $3::app.account_role)",
        [ctx.userId, userId, role],
      );
    } catch (error) {
      return databaseErrorResponse(error);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  try {
    if (!hasTrustedRequestOrigin(request)) {
      return NextResponse.json({ error: t("common.forbidden") }, { status: 403 });
    }
    const ctx = await requirePostgresRole("admin");

    const limit = checkRateLimit(
      `admin:memberRemove:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { userId } = await params;

    let data: string | undefined;
    try {
      const result = await getAuthPool().query<{ remove_account_member: string }>(
        "SELECT app.remove_account_member($1::uuid, $2::uuid)",
        [ctx.userId, userId],
      );
      data = result.rows[0]?.remove_account_member;
    } catch (error) {
      return databaseErrorResponse(error);
    }

    return NextResponse.json({ ok: true, newPersonalAccountId: data });
  } catch (err) {
    return toErrorResponse(err);
  }
}
