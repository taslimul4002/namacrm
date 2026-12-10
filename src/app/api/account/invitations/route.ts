import { NextResponse } from "next/server";

import { requirePostgresRole, toErrorResponse } from "@/lib/auth/account";
import { getCanonicalAppUrl, sendInvitationEmail } from "@/lib/auth/mailer";
import { hasTrustedRequestOrigin } from "@/lib/auth/origin";
import {
  clampExpiryDays,
  generateInviteToken,
  inviteExpiresAt,
} from "@/lib/auth/invitations";
import { isAccountRole } from "@/lib/auth/roles";
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getAuthPool } from "@/lib/postgres/auth-pool";
import { getT } from "@/lib/i18n/translate";

const t = getT("Api");
const MAX_LABEL_LEN = 80;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function GET() {
  try {
    const ctx = await requirePostgresRole("admin");
    const { rows } = await getAuthPool().query(
      "SELECT * FROM app.list_account_invitations($1::uuid)",
      [ctx.userId],
    );
    return NextResponse.json({ invitations: rows });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    if (!hasTrustedRequestOrigin(request)) {
      return NextResponse.json({ error: t("common.forbidden") }, { status: 403 });
    }

    const ctx = await requirePostgresRole("admin");
    const limit = checkRateLimit(
      `admin:inviteCreate:${ctx.userId}`,
      RATE_LIMITS.adminAction,
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = (await request.json().catch(() => null)) as
      | {
          email?: unknown;
          role?: unknown;
          expiresInDays?: unknown;
          label?: unknown;
        }
      | null;
    const email =
      typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
      return NextResponse.json(
        { error: t("account.invitations.emailInvalid") },
        { status: 400 },
      );
    }

    const role = body?.role;
    if (!isAccountRole(role) || role === "owner") {
      return NextResponse.json(
        { error: t("account.invitations.roleInvalid") },
        { status: 400 },
      );
    }

    const expiresInDays =
      typeof body?.expiresInDays === "number"
        ? body.expiresInDays
        : undefined;
    const expiryDays = clampExpiryDays(expiresInDays);
    const expiresAt = inviteExpiresAt(expiryDays);

    let label: string | null = null;
    if (typeof body?.label === "string") {
      const trimmed = body.label.trim();
      if (trimmed.length > MAX_LABEL_LEN) {
        return NextResponse.json(
          {
            error: t("account.invitations.labelTooLong", {
              max: MAX_LABEL_LEN,
            }),
          },
          { status: 400 },
        );
      }
      label = trimmed || null;
    }

    const { token, hash } = generateInviteToken();
    let invitation;
    try {
      const result = await getAuthPool().query(
        `SELECT * FROM app.create_account_invitation(
          $1::uuid, $2::text, $3::text, $4::app.account_role, $5::text, $6::timestamptz
        )`,
        [ctx.userId, email, hash, role, label, expiresAt.toISOString()],
      );
      invitation = result.rows[0];
    } catch (error) {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? error.code
          : undefined;
      if (code === "23505") {
        return NextResponse.json(
          { error: t("account.invitations.emailAlreadyMember") },
          { status: 409 },
        );
      }
      if (code === "42501") {
        return NextResponse.json({ error: t("common.forbidden") }, { status: 403 });
      }
      throw error;
    }

    if (!invitation) {
      throw new Error("Invitation creation returned no row");
    }

    const url = `${getCanonicalAppUrl()}/join/${encodeURIComponent(token)}`;
    try {
      await sendInvitationEmail({
        to: email,
        accountName: ctx.account.name,
        role,
        url,
        expiresAt,
      });
    } catch (error) {
      try {
        await getAuthPool().query(
          "SELECT app.revoke_account_invitation($1::uuid, $2::uuid)",
          [ctx.userId, invitation.id],
        );
      } catch (cleanupError) {
        console.error("[POST /api/account/invitations] failed to revoke undelivered invite", {
          name:
            cleanupError instanceof Error
              ? cleanupError.name
              : "UnknownError",
        });
      }
      console.error("[POST /api/account/invitations] email delivery failed", {
        name: error instanceof Error ? error.name : "UnknownError",
      });
      return NextResponse.json(
        { error: t("account.invitations.emailFailed") },
        { status: 502 },
      );
    }

    return NextResponse.json(
      { invitation, expiresInDays: expiryDays },
      { status: 201 },
    );
  } catch (err) {
    return toErrorResponse(err);
  }
}
