import { APIError } from 'better-auth';
import { NextResponse } from 'next/server';

import { getAuth } from '@/lib/auth/server';
import { hasTrustedRequestOrigin } from '@/lib/auth/origin';
import { hashInviteToken } from '@/lib/auth/invitations';
import {
  checkRateLimit,
  getClientIp,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';
import { getAuthPool } from '@/lib/postgres/auth-pool';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  if (!hasTrustedRequestOrigin(request)) {
    return NextResponse.json({ error: t('common.forbidden') }, { status: 403 });
  }

  const limit = checkRateLimit(
    `inviteAccept:${getClientIp(request)}`,
    RATE_LIMITS.invitationRedeem
  );
  if (!limit.success) return rateLimitResponse(limit);

  const { token } = await params;
  const body: unknown = await request.json().catch(() => null);
  const name =
    isRecord(body) && typeof body.name === 'string' ? body.name.trim() : '';
  const password =
    isRecord(body) && typeof body.password === 'string' ? body.password : '';

  if (
    !token ||
    !name ||
    name.length > 120 ||
    password.length < 8 ||
    password.length > 128
  ) {
    return NextResponse.json(
      { error: t('invitations.invalidSignup') },
      { status: 400 }
    );
  }

  const pool = getAuthPool();
  const client = await pool.connect();
  let transactionOpen = false;
  try {
    await client.query('BEGIN');
    transactionOpen = true;
    const { rows } = await client.query<{
      email: string;
    }>('SELECT email FROM app.reserve_account_invitation($1::text)', [
      hashInviteToken(token),
    ]);
    const invitation = rows[0];
    if (!invitation) {
      await client.query('ROLLBACK');
      transactionOpen = false;
      return NextResponse.json(
        { error: t('invitations.invalidSignup') },
        { status: 404 }
      );
    }

    const result = await getAuth().api.signUpEmail({
      body: {
        email: invitation.email,
        name,
        password,
      },
    });
    if (!result.user?.id) {
      throw new Error('Invitation signup returned no user');
    }
    await client.query(
      'SELECT app.redeem_account_invitation($1::uuid, $2::text, $3::text)',
      [result.user.id, invitation.email, hashInviteToken(token)]
    );
    await client.query('COMMIT');
    transactionOpen = false;

    return NextResponse.json(
      { ok: true, email: invitation.email },
      { status: 201 }
    );
  } catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('[POST invitation accept] rollback failed', {
          name:
            rollbackError instanceof Error
              ? rollbackError.name
              : 'UnknownError',
        });
      }
    }

    if (error instanceof APIError) {
      const status = Number(error.statusCode);
      if (status === 422 || status === 400) {
        return NextResponse.json(
          { error: t('invitations.accountExists') },
          { status: 409 }
        );
      }
    }

    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? error.code
        : undefined;
    if (code === '22023' || code === '23505') {
      return NextResponse.json(
        { error: t('invitations.invalidSignup') },
        { status: 409 }
      );
    }

    console.error('[POST invitation accept] failed', {
      name: error instanceof Error ? error.name : 'UnknownError',
      code,
    });
    return NextResponse.json(
      { error: t('invitations.signupFailed') },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
