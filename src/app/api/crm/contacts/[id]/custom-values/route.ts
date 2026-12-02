import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/api/v1/pagination';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

type Context = { params: Promise<{ id: string }> };
class InvalidFields extends Error {}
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
        'SELECT * FROM app.contact_custom_values WHERE contact_id = $1::uuid',
        [id]
      )
    );
    return NextResponse.json({ values: result.rows });
  } catch (error) {
    return toErrorResponse(error);
  }
}
export async function PUT(request: Request, { params }: Context) {
  try {
    const ctx = await requirePostgresRole('agent');
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const values = body?.values;
    if (
      !isUuid(id) ||
      !values ||
      typeof values !== 'object' ||
      Array.isArray(values) ||
      Object.entries(values).length > 100 ||
      !Object.entries(values).every(
        ([key, value]) =>
          isUuid(key) && typeof value === 'string' && value.length <= 10000
      )
    )
      return NextResponse.json(
        { error: 'Invalid custom values' },
        { status: 400 }
      );
    const entries = Object.entries(values) as [string, string][];
    const found = await withTenantTransaction(ctx, async (client) => {
      const contact = await client.query(
        'SELECT id FROM app.contacts WHERE id = $1::uuid',
        [id]
      );
      if (!contact.rowCount) return false;
      const ids = entries.map(([field]) => field);
      const fields = await client.query(
        'SELECT count(*)::int AS count FROM app.custom_fields WHERE id = ANY($1::uuid[])',
        [ids]
      );
      if (fields.rows[0].count !== ids.length) throw new InvalidFields();
      for (const [fieldId, value] of entries) {
        if (!value.trim()) {
          await client.query(
            'DELETE FROM app.contact_custom_values WHERE contact_id = $1::uuid AND custom_field_id = $2::uuid',
            [id, fieldId]
          );
        } else {
          await client.query(
            'INSERT INTO app.contact_custom_values (account_id, contact_id, custom_field_id, value) VALUES ($1::uuid, $2::uuid, $3::uuid, $4) ON CONFLICT (contact_id, custom_field_id) DO UPDATE SET value = EXCLUDED.value',
            [ctx.accountId, id, fieldId, value.trim()]
          );
        }
      }
      return true;
    });
    return found
      ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'Contact not found' }, { status: 404 });
  } catch (error) {
    if (error instanceof InvalidFields)
      return NextResponse.json({ error: 'Field not found' }, { status: 400 });
    return toErrorResponse(error);
  }
}
