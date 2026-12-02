import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export async function GET() {
  try {
    const ctx = await requirePostgresRole('viewer');
    const result = await withTenantTransaction(ctx, (client) =>
      client.query(
        `SELECT id, user_id, name, color, created_at
         FROM app.tags
         ORDER BY name`
      )
    );
    return NextResponse.json({ tags: result.rows });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
    try {
      const ctx = await requirePostgresRole('admin');
      const body = await request.json().catch(() => null);
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      const color = body?.color;
      if (!name || name.length > 40 || typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) {
        return NextResponse.json({ error: 'Invalid tag' }, { status: 400 });
      }
      const result = await withTenantTransaction(ctx, (client) =>
        client.query('INSERT INTO app.tags (user_id, account_id, name, color) VALUES ($1, $2, $3, $4) RETURNING *', [ctx.userId, ctx.accountId, name, color])
      );
      return NextResponse.json({ tag: result.rows[0] }, { status: 201 });
    } catch (error) {
      if ((error as { code?: string })?.code === '23505') return NextResponse.json({ error: 'Tag already exists' }, { status: 409 });
      return toErrorResponse(error);
  }
}
