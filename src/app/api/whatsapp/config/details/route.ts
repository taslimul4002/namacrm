import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';

export async function GET() {
  try {
    const context = await requirePostgresRole('viewer');
    const result = await withTenantTransaction(context, (client) =>
      client.query<{
        phone_number_id: string;
        waba_id: string | null;
        has_verify_token: boolean;
        registered_at: string | null;
        last_registration_error: string | null;
        mirror_inbound_media: boolean;
      }>(
        `SELECT phone_number_id, waba_id, verify_token IS NOT NULL AS has_verify_token,
                registered_at, last_registration_error, mirror_inbound_media
         FROM app.whatsapp_config WHERE account_id = $1`,
        [context.accountId],
      ),
    );
    return NextResponse.json({ config: result.rows[0] ?? null }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const context = await requirePostgresRole('admin');
    const limit = checkRateLimit(`whatsapp-admin:${context.userId}`, RATE_LIMITS.whatsappAdmin);
    if (!limit.success) return rateLimitResponse(limit);

    const body: unknown = await request.json().catch(() => null);
    if (
      !body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !('mirror_inbound_media' in body) ||
      typeof body.mirror_inbound_media !== 'boolean'
    ) {
      return NextResponse.json({ error: 'Invalid media retention setting' }, { status: 400 });
    }

    const result = await withTenantTransaction(context, (client) =>
      client.query(
        `UPDATE app.whatsapp_config SET mirror_inbound_media = $2
         WHERE account_id = $1 RETURNING id`,
        [context.accountId, body.mirror_inbound_media],
      ),
    );
    if (!result.rows.length) {
      return NextResponse.json({ error: 'WhatsApp configuration not found' }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
