import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export async function PATCH() {
  try {
    const context = await requirePostgresRole('viewer');
    const result = await withTenantTransaction(context, (client) =>
      client.query(
        `UPDATE app.notifications
         SET read_at = now()
         WHERE account_id = $1::uuid
           AND user_id = $2::uuid
           AND read_at IS NULL`,
        [context.accountId, context.userId]
      )
    );
    return NextResponse.json({ updated: result.rowCount ?? 0 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
