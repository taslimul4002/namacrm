import { NextResponse } from 'next/server';

import {
  requirePostgresRole,
  toErrorResponse,
} from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';
import { parseAccountSettingsPatch } from '@/lib/settings/account-settings';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export async function GET() {
  try {
    const context = await requirePostgresRole('viewer');
    const result = await withTenantTransaction(context, (client) =>
      client.query<{
        default_currency: string;
        reply_target_minutes: number;
      }>(
        `SELECT default_currency, reply_target_minutes
         FROM app.accounts
         WHERE id = $1::uuid`,
        [context.accountId]
      )
    );
    const settings = result.rows[0];
    if (!settings) {
      return NextResponse.json({ error: 'Account settings not found' }, { status: 404 });
    }
    return NextResponse.json({ settings }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const context = await requirePostgresRole('admin');
    const limit = checkRateLimit(
      `admin:account-settings:${context.userId}`,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);

    const body = await request.json().catch(() => null);
    const parsed = parseAccountSettingsPatch(body);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const result = await withTenantTransaction(context, (client) =>
      client.query<{
        default_currency: string;
        reply_target_minutes: number;
      }>(
        `UPDATE app.accounts
         SET default_currency = COALESCE($2::text, default_currency),
             reply_target_minutes = COALESCE($3::integer, reply_target_minutes)
         WHERE id = $1::uuid
         RETURNING default_currency, reply_target_minutes`,
        [
          context.accountId,
          parsed.value.default_currency ?? null,
          parsed.value.reply_target_minutes ?? null,
        ]
      )
    );
    const settings = result.rows[0];
    if (!settings) {
      return NextResponse.json({ error: 'Account settings not found' }, { status: 404 });
    }
    return NextResponse.json({ settings });
  } catch (error) {
    return toErrorResponse(error);
  }
}
