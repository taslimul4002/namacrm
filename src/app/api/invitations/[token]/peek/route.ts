import { NextResponse } from "next/server";

import { hashInviteToken } from "@/lib/auth/invitations";
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  RATE_LIMITS,
} from "@/lib/rate-limit";
import { getAuthPool } from "@/lib/postgres/auth-pool";

interface InvitationPeek {
  account_name: string;
  role: string;
  email: string;
  expires_at: string;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const limit = checkRateLimit(
    `peek:${getClientIp(request)}`,
    RATE_LIMITS.invitationPeek,
  );
  if (!limit.success) return rateLimitResponse(limit);

  const { token } = await params;
  if (!token) {
    return NextResponse.json(
      { ok: false, reason: "not_found" },
      { status: 404 },
    );
  }

  try {
    const { rows } = await getAuthPool().query<InvitationPeek>(
      "SELECT * FROM app.peek_account_invitation($1::text)",
      [hashInviteToken(token)],
    );
    const invitation = rows[0];
    if (!invitation) {
      return NextResponse.json(
        { ok: false, reason: "not_found" },
        { status: 404 },
      );
    }

    return NextResponse.json({
      ok: true,
      account_name: invitation.account_name,
      role: invitation.role,
      email: invitation.email,
      expires_at: invitation.expires_at,
    });
  } catch (error) {
    console.error("[GET invitation peek] failed", {
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { ok: false, reason: "server_error" },
      { status: 500 },
    );
  }
}
