import { NextResponse } from 'next/server';

import { isUuid } from '@/lib/api/v1/pagination';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

type RouteContext = { params: Promise<{ id: string }> };
const PAGE_SIZE = 200;

export async function GET(request: Request, { params }: RouteContext) {
  try {
    const ctx = await requirePostgresRole('viewer');
    const { id } = await params;
    const query = new URL(request.url).searchParams;
    const beforeId = query.get('beforeId');
    const beforeTime = query.get('beforeTime');
    if (
      !isUuid(id) ||
      ((beforeId === null) !== (beforeTime === null)) ||
      (beforeId !== null && !isUuid(beforeId)) ||
      (beforeTime !== null &&
        (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(beforeTime) ||
          Number.isNaN(Date.parse(beforeTime))))
    ) {
      return NextResponse.json({ error: 'Invalid message cursor' }, { status: 400 });
    }

    const result = await withTenantTransaction(ctx, async (client) => {
      const conversation = await client.query(
        'SELECT id FROM app.conversations WHERE account_id = $1 AND id = $2',
        [ctx.accountId, id],
      );
      if (!conversation.rows[0]) return null;
      const messages = await client.query(
        `SELECT m.*, to_char(m.created_at AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
         FROM app.messages m
         WHERE m.account_id = $1 AND m.conversation_id = $2
           AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
         ORDER BY m.created_at DESC, m.id DESC LIMIT $5`,
        [ctx.accountId, id, beforeTime, beforeId, PAGE_SIZE],
      );
      return messages.rows;
    });
    if (!result) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    return NextResponse.json({ messages: result, hasOlder: result.length === PAGE_SIZE });
  } catch (error) {
    return toErrorResponse(error);
  }
}
