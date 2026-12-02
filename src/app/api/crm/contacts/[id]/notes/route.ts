import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/api/v1/pagination';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

type Context = { params: Promise<{ id: string }> };
export async function GET(_request: Request, { params }: Context) {
  try {
    const ctx = await requirePostgresRole('viewer');
    const { id } = await params;
    if (!isUuid(id))
      return NextResponse.json(
        { error: 'Invalid contact id' },
        { status: 400 }
      );
    const result = await withTenantTransaction(ctx, (client) =>
      client.query(
        'SELECT * FROM app.contact_notes WHERE contact_id = $1::uuid ORDER BY created_at DESC',
        [id]
      )
    );
    return NextResponse.json({ notes: result.rows });
  } catch (error) {
    return toErrorResponse(error);
  }
}
export async function POST(request: Request, { params }: Context) {
  try {
    const ctx = await requirePostgresRole('agent');
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!isUuid(id) || !text || text.length > 10000)
      return NextResponse.json({ error: 'Invalid note' }, { status: 400 });
    const result = await withTenantTransaction(ctx, (client) =>
      client.query(
        'INSERT INTO app.contact_notes (account_id, contact_id, user_id, note_text) SELECT $1::uuid, id, $2::uuid, $3 FROM app.contacts WHERE id = $4::uuid RETURNING *',
        [ctx.accountId, ctx.userId, text, id]
      )
    );
    return result.rowCount
      ? NextResponse.json({ note: result.rows[0] }, { status: 201 })
      : NextResponse.json({ error: 'Contact not found' }, { status: 404 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
