import { NextResponse } from 'next/server';

import { isUuid } from '@/lib/api/v1/pagination';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const context = await requirePostgresRole('viewer');
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 });
    }

    const result = await withTenantTransaction(context, (client) =>
      client.query(
        `SELECT m.id, m.conversation_id, m.sender_type, m.content_type,
                m.content_text, m.created_at,
                c.name AS contact_name, c.wa_username AS contact_wa_username,
                c.phone AS contact_phone
         FROM app.messages AS m
         JOIN app.conversations AS v
           ON (v.id, v.account_id) = (m.conversation_id, m.account_id)
         JOIN app.contacts AS c
           ON (c.id, c.account_id) = (v.contact_id, v.account_id)
         WHERE m.id = $1::uuid AND m.account_id = $2::uuid`,
        [id, context.accountId],
      ),
    );
    const row = result.rows[0];
    if (!row) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 });
    }

    const {
      contact_name: name,
      contact_wa_username: wa_username,
      contact_phone: phone,
      ...message
    } = row;
    return NextResponse.json(
      { message, contact: { name, wa_username, phone } },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
