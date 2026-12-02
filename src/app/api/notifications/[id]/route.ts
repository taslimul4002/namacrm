import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export const runtime = 'nodejs';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(_request: Request, { params }: RouteContext) {
  try {
    const context = await requirePostgresRole('viewer');
    const { id } = await params;
    if (!UUID_PATTERN.test(id)) {
      return NextResponse.json(
        { error: 'Notification not found' },
        { status: 404 }
      );
    }

    const result = await withTenantTransaction(context, (client) =>
      client.query<{ id: string }>(
        `UPDATE app.notifications
         SET read_at = COALESCE(read_at, now())
         WHERE id = $1::uuid
           AND account_id = $2::uuid
           AND user_id = $3::uuid
         RETURNING id`,
        [id, context.accountId, context.userId]
      )
    );
    if (!result.rows[0]) {
      return NextResponse.json(
        { error: 'Notification not found' },
        { status: 404 }
      );
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
