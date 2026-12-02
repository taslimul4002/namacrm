import { NextResponse } from 'next/server';

import { isUuid } from '@/lib/api/v1/pagination';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

type RouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: RouteContext) {
  try {
    const ctx = await requirePostgresRole('agent');
    const { id } = await params;
    const body = await request.json().catch(() => null);
    if (!isUuid(id) || !body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid conversation update' }, { status: 400 });
    }

    const keys = Object.keys(body);
    if (keys.length !== 1) {
      return NextResponse.json({ error: 'Invalid conversation update' }, { status: 400 });
    }
    const key = keys[0];
    if (
      !(
        (key === 'status' && ['open', 'pending', 'closed'].includes(body.status)) ||
        (key === 'assigned_agent_id' &&
          (body.assigned_agent_id === null ||
            (typeof body.assigned_agent_id === 'string' && isUuid(body.assigned_agent_id)))) ||
        (key === 'unread_count' && body.unread_count === 0)
      )
    ) {
      return NextResponse.json({ error: 'Invalid conversation update' }, { status: 400 });
    }

    const result = await withTenantTransaction(ctx, async (client) => {
      const current = await client.query(
        'SELECT id FROM app.conversations WHERE account_id = $1 AND id = $2 FOR UPDATE',
        [ctx.accountId, id],
      );
      if (!current.rows[0]) return { kind: 'not_found' as const };

      if (key === 'assigned_agent_id' && body.assigned_agent_id !== null) {
        const member = await client.query(
          'SELECT 1 FROM app.account_memberships WHERE account_id = $1 AND user_id = $2',
          [ctx.accountId, body.assigned_agent_id],
        );
        if (!member.rows[0]) return { kind: 'invalid_assignee' as const };
      }

      // The column name comes only from the fixed allowlist above.
      const updated = await client.query(
        `UPDATE app.conversations SET ${key} = $3
         WHERE account_id = $1 AND id = $2 RETURNING *`,
        [ctx.accountId, id, body[key]],
      );
      return { kind: 'updated' as const, conversation: updated.rows[0] };
    });

    if (result.kind === 'not_found') {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }
    if (result.kind === 'invalid_assignee') {
      return NextResponse.json({ error: 'Assignee is not an account member' }, { status: 409 });
    }
    return NextResponse.json({ conversation: result.conversation });
  } catch (error) {
    if ((error as { code?: string })?.code === '23503') {
      return NextResponse.json({ error: 'Assignee is not an account member' }, { status: 409 });
    }
    return toErrorResponse(error);
  }
}
