import { NextResponse } from 'next/server';
import type { PoolClient } from 'pg';

import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { isUuid } from '@/lib/api/v1/pagination';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

class InvalidContactDataError extends Error {}

function parseTagIds(raw: string | null): string[] | null {
  if (!raw) return [];
  const ids = [...new Set(raw.split(',').map((id) => id.trim()))];
  return ids.length <= 100 && ids.every(isUuid) ? ids : null;
}

function escapedSearchPattern(search: string): string {
  return `%${search.replace(/[\\%_]/g, '\\$&')}%`;
}

async function loadContactPage(
  client: PoolClient,
  search: string,
  tagIds: string[],
  limit: number,
  offset: number
) {
  const pattern = escapedSearchPattern(search);
  const values = [pattern, tagIds, limit, offset];
  const where = `
    ($1 = '%%' OR c.name ILIKE $1 ESCAPE chr(92)
      OR c.phone ILIKE $1 ESCAPE chr(92)
      OR c.email ILIKE $1 ESCAPE chr(92))
    AND (
      cardinality($2::uuid[]) = 0
      OR EXISTS (
        SELECT 1 FROM app.contact_tags AS filter_tags
        WHERE filter_tags.account_id = c.account_id
          AND filter_tags.contact_id = c.id
          AND filter_tags.tag_id = ANY($2::uuid[])
      )
    )`;

  const [countResult, rowsResult] = await Promise.all([
    client.query<{ total_count: string }>(
      `SELECT count(*)::text AS total_count
       FROM app.contacts AS c
       WHERE ${where}`,
      values.slice(0, 2)
    ),
    client.query(
      `SELECT c.*,
        COALESCE((
          SELECT json_agg(json_build_object(
            'id', t.id,
            'user_id', t.user_id,
            'name', t.name,
            'color', t.color,
            'created_at', t.created_at
          ) ORDER BY t.name)
          FROM app.contact_tags AS ct
          JOIN app.tags AS t
            ON t.id = ct.tag_id AND t.account_id = ct.account_id
          WHERE ct.account_id = c.account_id AND ct.contact_id = c.id
        ), '[]'::json) AS tags
       FROM app.contacts AS c
       WHERE ${where}
       ORDER BY c.created_at DESC, c.id
       LIMIT $3 OFFSET $4`,
      values
    ),
  ]);

  return {
    contacts: rowsResult.rows,
    totalCount: Number(countResult.rows[0]?.total_count ?? 0),
  };
}

export async function GET(request: Request) {
  try {
    const ctx = await requirePostgresRole('viewer');
    const params = new URL(request.url).searchParams;
    const rawPage = params.get('page');
    const rawPageSize = params.get('pageSize');
    const page = rawPage === null ? 0 : Number(rawPage);
    const pageSize =
      rawPageSize === null ? DEFAULT_PAGE_SIZE : Number(rawPageSize);
    const tagIds = parseTagIds(params.get('tagIds'));

    if (
      !Number.isSafeInteger(page) ||
      page < 0 ||
      !Number.isSafeInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > MAX_PAGE_SIZE ||
      tagIds === null
    ) {
      return NextResponse.json(
        { error: 'Invalid contacts query' },
        { status: 400 }
      );
    }

    const result = await withTenantTransaction(ctx, (client) =>
      loadContactPage(
        client,
        params.get('search')?.trim() ?? '',
        tagIds,
        pageSize,
        page * pageSize
      )
    );
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof InvalidContactDataError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return toErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await requirePostgresRole('agent');
    const body = (await request.json().catch(() => null)) as {
      phone?: unknown;
      name?: unknown;
      email?: unknown;
      company?: unknown;
      tagIds?: unknown;
    } | null;
    const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const email = typeof body?.email === 'string' ? body.email.trim() : '';
    const company =
      typeof body?.company === 'string' ? body.company.trim() : '';
    const tagIds = body?.tagIds ?? [];

    if (
      !phone ||
      phone.length > 64 ||
      !parseInternationalPhone(phone) ||
      name.length > 200 ||
      email.length > 320 ||
      company.length > 200 ||
      !Array.isArray(tagIds) ||
      tagIds.length > 100 ||
      !tagIds.every((id) => typeof id === 'string' && isUuid(id))
    ) {
      return NextResponse.json(
        { error: 'Invalid contact data' },
        { status: 400 }
      );
    }

    const contact = await withTenantTransaction(ctx, async (client) => {
      const inserted = await client.query(
        `INSERT INTO app.contacts
          (user_id, account_id, phone, name, email, company)
         VALUES ($1::uuid, $2::uuid, $3, NULLIF($4, ''), NULLIF($5, ''),
           NULLIF($6, ''))
         RETURNING *`,
        [ctx.userId, ctx.accountId, phone, name, email, company]
      );
      const row = inserted.rows[0];
      const uniqueTagIds = [...new Set(tagIds as string[])];

      if (uniqueTagIds.length) {
        const linked = await client.query(
          `INSERT INTO app.contact_tags (account_id, contact_id, tag_id)
           SELECT $1::uuid, $2::uuid, t.id
           FROM app.tags AS t
           WHERE t.account_id = $1::uuid AND t.id = ANY($3::uuid[])
           RETURNING tag_id`,
          [ctx.accountId, row.id, uniqueTagIds]
        );
        if (linked.rowCount !== uniqueTagIds.length) {
          throw new InvalidContactDataError(
            'One or more selected tags are unavailable'
          );
        }
      }

      return row;
    });

    return NextResponse.json({ contact }, { status: 201 });
  } catch (error) {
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
