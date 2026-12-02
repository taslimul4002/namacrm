import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/api/v1/pagination';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requirePostgresRole('admin');
    const { id } = await params;
    if (!isUuid(id))
      return NextResponse.json({ error: 'Invalid tag id' }, { status: 400 });
    const result = await withTenantTransaction(ctx, (client) =>
      client.query('DELETE FROM app.tags WHERE id = $1::uuid RETURNING id', [
        id,
      ])
    );
    return result.rowCount
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'Tag not found' }, { status: 404 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
