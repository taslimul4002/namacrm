import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export async function GET() {
  try {
    const context = await requirePostgresRole('viewer');
    const result = await withTenantTransaction(context, (client) =>
      client.query<{ count: number }>(
        `SELECT count(*)::int AS count
         FROM app.notifications
         WHERE account_id = $1::uuid
           AND user_id = $2::uuid
           AND read_at IS NULL`,
        [context.accountId, context.userId]
      )
    );
    return NextResponse.json(
      { count: result.rows[0]?.count ?? 0 },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
