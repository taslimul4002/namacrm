import { NextResponse } from 'next/server';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export async function GET() {
  try {
    const ctx = await requirePostgresRole('viewer');
    const result = await withTenantTransaction(ctx, (client) =>
      client.query(
        'SELECT (SELECT count(*)::int FROM app.tags) AS tags, (SELECT count(*)::int FROM app.custom_fields) AS "customFields"'
      )
    );
    return NextResponse.json(result.rows[0]);
  } catch (error) {
    return toErrorResponse(error);
  }
}
