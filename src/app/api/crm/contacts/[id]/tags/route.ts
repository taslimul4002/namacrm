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
        'SELECT tag_id FROM app.contact_tags WHERE contact_id = $1::uuid',
        [id]
      )
    );
    return NextResponse.json({ tagIds: result.rows.map((row) => row.tag_id) });
  } catch (error) {
    return toErrorResponse(error);
  }
}

async function mutate(request: Request, { params }: Context, add: boolean) {
  try {
    const ctx = await requirePostgresRole('agent');
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const tagId = body?.tag_id;
    if (!isUuid(id) || typeof tagId !== 'string' || !isUuid(tagId))
      return NextResponse.json(
        { error: 'Invalid contact or tag id' },
        { status: 400 }
      );
    const result = await withTenantTransaction(ctx, async (client) => {
      const available = await client.query(
        'SELECT EXISTS(SELECT 1 FROM app.contacts WHERE id = $1::uuid) AS contact, EXISTS(SELECT 1 FROM app.tags WHERE id = $2::uuid) AS tag',
        [id, tagId]
      );
      if (!available.rows[0]?.contact || !available.rows[0]?.tag) return null;
      return add
        ? client.query(
            'INSERT INTO app.contact_tags (account_id, contact_id, tag_id) VALUES ($1::uuid, $2::uuid, $3::uuid) ON CONFLICT (contact_id, tag_id) DO NOTHING RETURNING id',
            [ctx.accountId, id, tagId]
          )
        : client.query(
            'DELETE FROM app.contact_tags WHERE contact_id = $1::uuid AND tag_id = $2::uuid RETURNING id',
            [id, tagId]
          );
    });
    if (!result)
      return NextResponse.json(
        { error: 'Contact or tag not found' },
        { status: 404 }
      );
    return NextResponse.json({ ok: true, added: add && !!result.rowCount });
  } catch (error) {
    return toErrorResponse(error);
  }
}
export const POST = (request: Request, context: Context) =>
  mutate(request, context, true);
export const DELETE = (request: Request, context: Context) =>
  mutate(request, context, false);
