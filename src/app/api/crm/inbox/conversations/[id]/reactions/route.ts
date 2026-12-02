import { NextResponse } from 'next/server';

import { isUuid } from '@/lib/api/v1/pagination';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const ctx = await requirePostgresRole('viewer');
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Invalid conversation id' }, { status: 400 });
    const reactions = await withTenantTransaction(ctx, async (client) => {
      const conversation = await client.query(
        'SELECT id FROM app.conversations WHERE account_id = $1 AND id = $2',
        [ctx.accountId, id],
      );
      if (!conversation.rows[0]) return null;
      const result = await client.query(
        'SELECT * FROM app.message_reactions WHERE account_id = $1 AND conversation_id = $2',
        [ctx.accountId, id],
      );
      return result.rows;
    });
    if (!reactions) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    return NextResponse.json({ reactions });
  } catch (error) {
    return toErrorResponse(error);
  }
}
