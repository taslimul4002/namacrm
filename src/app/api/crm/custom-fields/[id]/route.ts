import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/api/v1/pagination';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

type Context = { params: Promise<{ id: string }> };
export async function PATCH(request: Request, { params }: Context) {
  try {
    const ctx = await requirePostgresRole('admin');
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!isUuid(id) || !name || name.length > 200)
      return NextResponse.json({ error: 'Invalid field' }, { status: 400 });
    const result = await withTenantTransaction(ctx, (client) =>
      client.query(
        'UPDATE app.custom_fields SET field_name = $1 WHERE id = $2::uuid RETURNING *',
        [name, id]
      )
    );
    return result.rowCount
      ? NextResponse.json({ field: result.rows[0] })
      : NextResponse.json({ error: 'Field not found' }, { status: 404 });
  } catch (error) {
    if ((error as { code?: string })?.code === '23505')
      return NextResponse.json(
        { error: 'Field already exists' },
        { status: 409 }
      );
    return toErrorResponse(error);
  }
}
export async function DELETE(_request: Request, { params }: Context) {
  try {
    const ctx = await requirePostgresRole('admin');
    const { id } = await params;
    if (!isUuid(id))
      return NextResponse.json({ error: 'Invalid field id' }, { status: 400 });
    const result = await withTenantTransaction(ctx, (client) =>
      client.query(
        'DELETE FROM app.custom_fields WHERE id = $1::uuid RETURNING id',
        [id]
      )
    );
    return result.rowCount
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'Field not found' }, { status: 404 });
  } catch (error) {
    return toErrorResponse(error);
  }
}
