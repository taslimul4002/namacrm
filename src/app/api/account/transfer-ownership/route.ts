// ============================================================
// POST /api/account/transfer-ownership
//
// Owner only. Atomically:
//   - demotes the current owner to 'admin'
//   - promotes the target member to 'owner'
//   - updates accounts.owner_user_id
//
// The atomic part lives in the `transfer_account_ownership`
// SECURITY DEFINER function (migration 0002). This route validates
// shape and forwards.
//
// Why a separate endpoint instead of PATCH /members/[userId]?
//   The semantics differ: transfer demotes the current owner as
//   a side-effect and changes the owner_user_id pointer on
//   `accounts`. Making it explicit prevents the "I clicked the
//   role dropdown by mistake" failure mode where an admin would
//   silently hand their account away.
// ============================================================

import { NextResponse } from "next/server";

import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { hasTrustedRequestOrigin } from "@/lib/auth/origin";
import { getAuthPool } from "@/lib/postgres/auth-pool";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");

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
    return NextResponse.json({ error: message || t('account.transferFailed') }, { status: 400 });
  }
  console.error("[transfer-ownership] database error:", {
    name: error instanceof Error ? error.name : "UnknownError",
    code,
  });
  return NextResponse.json(
    { error: t('account.transferFailed') },
    { status: 500 },
  );
}

// Crude shape check — full UUID validation happens DB-side when
// the FK / lookup runs. This guards against obviously-wrong input
// (numbers, objects) before we round-trip.
function looksLikeUuid(v: unknown): v is string {
  return (
    typeof v === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
  );
}

export async function POST(request: Request) {
  try {
    if (!hasTrustedRequestOrigin(request)) {
      return NextResponse.json({ error: t("common.forbidden") }, { status: 403 });
    }
    // `requireRole('owner')` is belt-and-braces — the RPC checks
    // this too, but failing fast here saves a Supabase round trip
    // on the obvious "admin trying to transfer" case.
    const ctx = await requireRole("owner");

    // Rate-limit owner-only transfers. Legitimate use is one click
    // every few months at most; a script run in a loop would
    // produce a noisy audit trail. 30/min is well above any human
    // pace and bounds the noise.
    const limit = checkRateLimit(
      `admin:transferOwnership:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as
      | { newOwnerUserId?: unknown }
      | null;
    const newOwnerUserId = body?.newOwnerUserId;

    if (!looksLikeUuid(newOwnerUserId)) {
      return NextResponse.json(
        { error: t('account.newOwnerInvalid') },
        { status: 400 },
      );
    }

    try {
      await getAuthPool().query(
        "SELECT app.transfer_account_ownership($1::uuid, $2::uuid)",
        [ctx.userId, newOwnerUserId],
      );
    } catch (error) {
      return databaseErrorResponse(error);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
