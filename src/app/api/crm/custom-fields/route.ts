import { NextResponse } from 'next/server';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export async function GET() {
  try {
    const ctx = await requirePostgresRole('viewer');
    const result = await withTenantTransaction(ctx, (client) =>
      client.query('SELECT * FROM app.custom_fields ORDER BY field_name')
    );
    return NextResponse.json({ fields: result.rows });
  } catch (error) {
    return toErrorResponse(error);
  }
}
export async function POST(request: Request) {
  try {
    const ctx = await requirePostgresRole('admin');
    const body = await request.json().catch(() => null);
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > 200)
      return NextResponse.json(
        { error: 'Invalid field name' },
        { status: 400 }
      );
    const result = await withTenantTransaction(ctx, (client) =>
      client.query(
        "INSERT INTO app.custom_fields (user_id, account_id, field_name, field_type) VALUES ($1::uuid, $2::uuid, $3, 'text') RETURNING *",
        [ctx.userId, ctx.accountId, name]
      )
    );
    return NextResponse.json({ field: result.rows[0] }, { status: 201 });
  } catch (error) {
    if ((error as { code?: string })?.code === '23505')
      return NextResponse.json(
        { error: 'Field already exists' },
        { status: 409 }
      );
    return toErrorResponse(error);
  }
}
