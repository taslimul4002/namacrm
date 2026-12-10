// ============================================================
// DELETE /api/account/invitations/[id]
//
// Admin+. Revokes a pending invitation by id. RLS on
// `account_invitations` already restricts the DELETE to admins
// of the inviting account; we lean on it and skip the explicit
// ownership check.
//
// We intentionally delete the row outright rather than soft-
// deleting (a "revoked_at" flag). Once revoked, an invite is
// dead forever — there's no UX where a former invite should be
// listed; the plaintext token is gone too. Hard delete keeps
// the table small.
// ============================================================

import { NextResponse } from "next/server";

import { requirePostgresRole, toErrorResponse } from "@/lib/auth/account";
import { hasTrustedRequestOrigin } from "@/lib/auth/origin";
import { getAuthPool } from "@/lib/postgres/auth-pool";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    if (!hasTrustedRequestOrigin(request)) {
      return NextResponse.json({ error: t("common.forbidden") }, { status: 403 });
    }

    const ctx = await requirePostgresRole("admin");

    const limit = checkRateLimit(
      `admin:inviteRevoke:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const { id } = await params;

    const { rows } = await getAuthPool().query<{ revoked: boolean }>(
      `SELECT app.revoke_account_invitation($1::uuid, $2::uuid) AS revoked`,
      [ctx.userId, id],
    );

    if (!rows[0]?.revoked) {
      return NextResponse.json(
        { error: t('account.invitations.notFound') },
        { status: 404 },
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
