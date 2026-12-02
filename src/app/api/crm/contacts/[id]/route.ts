import { NextResponse } from 'next/server';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';

class InvalidContactDataError extends Error {}

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, { params }: RouteContext) {
  try {
    const ctx = await requirePostgresRole('viewer');
    const { id } = await params;
    if (!isUuid(id)) return NextResponse.json({ error: 'Invalid contact id' }, { status: 400 });
    const result = await withTenantTransaction(ctx, (client) =>
      client.query('SELECT * FROM app.contacts WHERE id = $1::uuid', [id])
    );
    if (!result.rows[0]) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    return NextResponse.json({ contact: result.rows[0] });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PATCH(request: Request, { params }: RouteContext) {
  try {
    const ctx = await requirePostgresRole('agent');
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json(
        { error: 'Invalid contact id' },
        { status: 400 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      phone?: unknown;
      name?: unknown;
      email?: unknown;
      company?: unknown;
      tagIds?: unknown;
    } | null;
    if (!body || Object.keys(body).length === 0) {
      return NextResponse.json(
        { error: 'No contact fields provided' },
        { status: 400 }
      );
    }

    const hasPhone = Object.prototype.hasOwnProperty.call(body, 'phone');
    const hasName = Object.prototype.hasOwnProperty.call(body, 'name');
    const hasEmail = Object.prototype.hasOwnProperty.call(body, 'email');
    const hasCompany = Object.prototype.hasOwnProperty.call(body, 'company');
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const company = typeof body.company === 'string' ? body.company.trim() : '';
    const tagIds = body.tagIds;

    if (
      (hasPhone && (!phone || phone.length > 64)) ||
      (hasName && body.name !== null && typeof body.name !== 'string') ||
      name.length > 200 ||
      (hasEmail && body.email !== null && typeof body.email !== 'string') ||
      email.length > 320 ||
      (hasCompany &&
        body.company !== null &&
        typeof body.company !== 'string') ||
      company.length > 200 ||
      (tagIds !== undefined &&
        (!Array.isArray(tagIds) ||
          tagIds.length > 100 ||
          !tagIds.every((tagId) => typeof tagId === 'string' && isUuid(tagId))))
    ) {
      return NextResponse.json(
        { error: 'Invalid contact data' },
        { status: 400 }
      );
    }

    const contact = await withTenantTransaction(ctx, async (client) => {
      const current = await client.query<{ phone: string }>(
        'SELECT phone FROM app.contacts WHERE id = $1::uuid',
        [id]
      );
      if (!current.rows[0]) return null;
      if (
        hasPhone &&
        phone !== current.rows[0].phone &&
        !parseInternationalPhone(phone)
      ) {
        throw new InvalidContactDataError(
          'A changed phone number must include its country code'
        );
      }

      const updated = await client.query(
        `UPDATE app.contacts
         SET phone = CASE WHEN $1::boolean THEN $2 ELSE phone END,
             name = CASE WHEN $3::boolean THEN NULLIF($4, '') ELSE name END,
             email = CASE WHEN $5::boolean THEN NULLIF($6, '') ELSE email END,
             company = CASE WHEN $7::boolean THEN NULLIF($8, '') ELSE company END,
             updated_at = now()
         WHERE id = $9::uuid
         RETURNING *`,
        [
          hasPhone,
          phone,
          hasName,
          name,
          hasEmail,
          email,
          hasCompany,
          company,
          id,
        ]
      );
      const row = updated.rows[0];
      if (!row) return null;

      if (Array.isArray(tagIds)) {
        const uniqueTagIds = [...new Set(tagIds as string[])];
        if (uniqueTagIds.length) {
          const available = await client.query(
            `SELECT count(*)::int AS count
             FROM app.tags
             WHERE account_id = $1::uuid AND id = ANY($2::uuid[])`,
            [ctx.accountId, uniqueTagIds]
          );
          if (available.rows[0]?.count !== uniqueTagIds.length) {
            throw new InvalidContactDataError(
              'One or more selected tags are unavailable'
            );
          }
        }
        await client.query(
          `DELETE FROM app.contact_tags
           WHERE account_id = $1::uuid AND contact_id = $2::uuid
             AND NOT (tag_id = ANY($3::uuid[]))`,
          [ctx.accountId, id, uniqueTagIds]
        );
        if (uniqueTagIds.length) {
          await client.query(
            `INSERT INTO app.contact_tags (account_id, contact_id, tag_id)
             SELECT $1::uuid, $2::uuid, t.id
             FROM app.tags AS t
             WHERE t.account_id = $1::uuid AND t.id = ANY($3::uuid[])
             ON CONFLICT (contact_id, tag_id) DO NOTHING`,
            [ctx.accountId, id, uniqueTagIds]
          );
        }
      }

      return row;
    });

    if (!contact) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }
    return NextResponse.json({ contact });
  } catch (error) {
    if (error instanceof InvalidContactDataError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error && typeof error === 'object' && 'code' in error) {
      const code = (error as { code?: unknown }).code;
      if (code === '23505') {
        return NextResponse.json(
          { error: 'A contact with this phone number already exists' },
          { status: 409 }
        );
      }
    }
    return toErrorResponse(error);
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  try {
    const ctx = await requirePostgresRole('agent');
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json(
        { error: 'Invalid contact id' },
        { status: 400 }
      );
    }

    const deleted = await withTenantTransaction(ctx, (client) =>
      client.query(
        'DELETE FROM app.contacts WHERE id = $1::uuid RETURNING id',
        [id]
      )
    );
    if (!deleted.rowCount) {
      return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return toErrorResponse(error);
  }
}
