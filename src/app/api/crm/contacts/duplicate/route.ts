import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { normalizePhone, phoneVariants } from '@/lib/whatsapp/phone-utils';
import { pickBestPhoneMatch } from '@/lib/contacts/dedupe';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export async function GET(request: Request) {
  try {
    const ctx = await requirePostgresRole('viewer');
    const phone = new URL(request.url).searchParams.get('phone')?.trim() ?? '';
    const normalized = normalizePhone(phone);
    if (!normalized) {
      return NextResponse.json({ contact: null });
    }
    const variants = phoneVariants(normalized);
    const result = await withTenantTransaction(ctx, (client) =>
      client.query(
        `SELECT id, phone, name
         FROM app.contacts
         WHERE phone_normalized = ANY($1::text[])`,
        [variants]
      )
    );
    return NextResponse.json({
      contact: pickBestPhoneMatch(result.rows, phone),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
