import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/auth/account";
import { hasTrustedRequestOrigin } from "@/lib/auth/origin";
import { hashInviteToken } from "@/lib/auth/invitations";
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getAuthPool } from "@/lib/postgres/auth-pool";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  if (!hasTrustedRequestOrigin(request)) {
    return NextResponse.json({ error: t("common.forbidden") }, { status: 403 });
  }

  const limit = checkRateLimit(
    `redeem:${getClientIp(request)}`,
    RATE_LIMITS.invitationRedeem,
  );
  if (!limit.success) return rateLimitResponse(limit);

  const { token } = await params;
  if (!token) {
    return NextResponse.json(
      { error: t("invitations.missingToken") },
      { status: 400 },
    );
  }

  try {
    const user = await getCurrentUser();
    const { rows } = await getAuthPool().query<{ account_id: string }>(
      "SELECT app.redeem_account_invitation($1::uuid, $2::text, $3::text) AS account_id",
      [user.id, user.email, hashInviteToken(token)],
    );
    return NextResponse.json({ ok: true, accountId: rows[0]?.account_id });
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? error.code
        : undefined;
    if (error instanceof Error && error.name === "UnauthorizedError") {
      return NextResponse.json(
        { error: t("common.unauthorized") },
        { status: 401 },
      );
    }
    if (code === "42501") {
      return NextResponse.json({ error: t("common.forbidden") }, { status: 403 });
    }
    if (code === "22023" || code === "23505") {
      return NextResponse.json(
        { error: t("invitations.redeemFailed") },
        { status: code === "23505" ? 409 : 400 },
      );
    }
    console.error("[POST invitation redeem] failed", {
      name: error instanceof Error ? error.name : "UnknownError",
      code,
    });
    return NextResponse.json(
      { error: t("invitations.redeemFailed") },
      { status: 500 },
    );
  }
}
