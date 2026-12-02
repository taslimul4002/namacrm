import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

class ContactBulkDeleteError extends Error {
  readonly status = 404;
}

export async function POST(request: Request) {
  try {
    const ctx = await requirePostgresRole('agent');
    const body = (await request.json().catch(() => null)) as {
      ids?: unknown;
    } | null;
    if (
      !Array.isArray(body?.ids) ||
      body.ids.length === 0 ||
      body.ids.length > 100 ||
      !body.ids.every((id) => typeof id === 'string' && isUuid(id))
    ) {
      return NextResponse.json(
        { error: 'Invalid contact ids' },
        { status: 400 }
      );
    }

    const ids = [...new Set(body.ids as string[])];
    const result = await withTenantTransaction(ctx, async (client) => {
      const deleted = await client.query(
        `DELETE FROM app.contacts
         WHERE id = ANY($1::uuid[])
         RETURNING id`,
        [ids]
      );
      if (deleted.rowCount !== ids.length) {
        throw new ContactBulkDeleteError('One or more contacts were not found');
      }
      return deleted.rowCount;
    });

    return NextResponse.json({ deleted: result });
  } catch (error) {
    if (error instanceof ContactBulkDeleteError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    return toErrorResponse(error);
  }
}
