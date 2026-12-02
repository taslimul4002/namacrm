import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export const runtime = 'nodejs';

type PresenceStatus = 'online' | 'away';

export async function GET() {
  try {
    const context = await requirePostgresRole('viewer');
    const result = await withTenantTransaction(context, (client) =>
      client.query(
        `SELECT user_id, status, last_seen_at
         FROM app.member_presence
         WHERE account_id = $1::uuid
         ORDER BY user_id`,
        [context.accountId],
      ),
    );
    return NextResponse.json(
      { presence: result.rows },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const context = await requirePostgresRole('viewer');
    const body = await request.json().catch(() => null);
    if (
      !body ||
      typeof body !== 'object' ||
      (body.status !== 'online' && body.status !== 'away')
    ) {
      return NextResponse.json(
        { error: 'Invalid presence status' },
        { status: 400 },
      );
    }
    const status: PresenceStatus = body.status;
    const result = await withTenantTransaction(context, (client) =>
      client.query(
        `INSERT INTO app.member_presence
          (account_id, user_id, status, last_seen_at)
         VALUES ($1::uuid, $2::uuid, $3, now())
         ON CONFLICT (account_id, user_id)
         DO UPDATE SET status = EXCLUDED.status, last_seen_at = now()
         RETURNING user_id, status, last_seen_at`,
        [context.accountId, context.userId, status],
      ),
    );
    return NextResponse.json({ presence: result.rows[0] });
  } catch (error) {
    return toErrorResponse(error);
  }
}
