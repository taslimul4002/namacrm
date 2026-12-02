import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export async function GET(request: Request) {
  try {
    const ctx = await requirePostgresRole('viewer');
    const contactId = new URL(request.url).searchParams.get('contactId');
    if (contactId !== null && !isUuid(contactId)) {
      return NextResponse.json({ error: 'Invalid contact id' }, { status: 400 });
    }
    const result = await withTenantTransaction(ctx, (client) =>
      client.query(
        `SELECT c.*, to_jsonb(contact) || jsonb_build_object(
          'tags', COALESCE((
            SELECT jsonb_agg(to_jsonb(t) ORDER BY t.name)
            FROM app.contact_tags ct
            JOIN app.tags t ON t.id = ct.tag_id AND t.account_id = ct.account_id
            WHERE ct.account_id = contact.account_id AND ct.contact_id = contact.id
          ), '[]'::jsonb)
        ) AS contact
        FROM app.conversations c
        JOIN app.contacts contact ON contact.id = c.contact_id AND contact.account_id = c.account_id
        WHERE c.account_id = $1 AND ($2::uuid IS NULL OR c.contact_id = $2::uuid)
        ORDER BY c.last_message_at DESC NULLS LAST, c.id`,
        [ctx.accountId, contactId],
      ),
    );
    return NextResponse.json({ conversations: result.rows });
  } catch (error) {
    return toErrorResponse(error);
  }
}
