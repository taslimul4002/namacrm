import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export async function GET() {
  try {
    const context = await requirePostgresRole('viewer');
    const result = await withTenantTransaction(context, (client) =>
      client.query('SELECT * FROM app.list_my_notifications()')
    );
    return NextResponse.json(
      { notifications: result.rows },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}
