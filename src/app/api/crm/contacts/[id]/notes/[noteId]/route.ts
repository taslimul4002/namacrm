import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/api/v1/pagination';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; noteId: string }> }
) {
  try {
    const ctx = await requirePostgresRole('agent');
    const { id, noteId } = await params;
    if (!isUuid(id) || !isUuid(noteId))
      return NextResponse.json({ error: 'Invalid id' }, { status: 400 });
    const result = await withTenantTransaction(ctx, (client) =>
      client.query(
        'DELETE FROM app.contact_notes WHERE id = $1::uuid AND contact_id = $2::uuid RETURNING id',
        [noteId, id]
      )
    );
    return result.rowCount
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'Note not found' }, { status: 404 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
