import { NextResponse } from 'next/server';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { hasMinRole } from '@/lib/auth/roles';
import { dedupeByPhone } from '@/lib/contacts/dedupe';
import type { ParsedContactRow } from '@/lib/contacts/parse-contact-csv';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';

export async function POST(request: Request) {
  try {
    const ctx = await requirePostgresRole('agent');
    const body = await request.json().catch(() => null);
    const rows = body?.rows;
    if (
      !Array.isArray(rows) ||
      rows.length > 50 ||
      !rows.every(
        (row) =>
          row &&
          typeof row === 'object' &&
          typeof row.phone === 'string' &&
          row.phone.length <= 10000 &&
          ['name', 'email', 'company'].every(
            (key) =>
              row[key] === undefined ||
              (typeof row[key] === 'string' && row[key].length <= 10000)
          ) &&
          Array.isArray(row.tagNames) &&
          row.tagNames.length <= 100 &&
          row.tagNames.every(
            (name: unknown) =>
              typeof name === 'string' && name.length <= 10000
          )
      )
    )
      return NextResponse.json(
        { error: 'Invalid import rows' },
        { status: 400 }
      );
    const { unique, duplicates, invalid } = dedupeByPhone(
      rows as ParsedContactRow[]
    );
    const result = await withTenantTransaction(ctx, async (client) => {
      let imported = 0,
        skipped = duplicates,
        failed = 0,
        tagsAssigned = 0;
      const failedDetails: { phone: string; name?: string; reason: string }[] =
        [];
      const skippedNames = new Map<string, string>();
      const tagRows = await client.query<{ id: string; name: string }>(
        'SELECT id, name FROM app.tags ORDER BY created_at, id'
      );
      const tags = new Map<string, string>();
      for (const tag of tagRows.rows)
        if (!tags.has(tag.name.trim().toLowerCase()))
          tags.set(tag.name.trim().toLowerCase(), tag.id);
      for (const row of unique) {
        if (
          row.phone.length > 64 ||
          (row.name?.length ?? 0) > 200 ||
          (row.email?.length ?? 0) > 320 ||
          (row.company?.length ?? 0) > 200 ||
          row.tagNames.some((name) => name.trim().length > 40)
        ) {
          failed++;
          failedDetails.push({ phone: row.phone, name: row.name, reason: 'Contact data is too long' });
          continue;
        }
        await client.query('SAVEPOINT import_row');
        try {
          const inserted = await client.query(
            `INSERT INTO app.contacts (user_id, account_id, phone, name, email, company)
             VALUES ($1::uuid, $2::uuid, $3, NULLIF($4, ''), NULLIF($5, ''), NULLIF($6, ''))
             ON CONFLICT DO NOTHING RETURNING id`,
            [
              ctx.userId,
              ctx.accountId,
              row.phone.trim(),
              row.name?.trim() ?? '',
              row.email?.trim() ?? '',
              row.company?.trim() ?? '',
            ]
          );
          if (!inserted.rowCount) {
            skipped++;
            await client.query('RELEASE SAVEPOINT import_row');
            continue;
          }
          const contactId = inserted.rows[0].id;
          let rowTags = 0;
          const assigned = new Set<string>();
          const createdTags = new Map<string, string>();
          const rowSkippedNames = new Map<string, string>();
          for (const raw of row.tagNames) {
            const name = raw.trim();
            const key = name.toLowerCase();
            if (!key || assigned.has(key)) continue;
            assigned.add(key);
            let tagId = tags.get(key) ?? createdTags.get(key);
            if (!tagId && hasMinRole(ctx.role, 'admin')) {
              const created = await client.query(
                "INSERT INTO app.tags (user_id, account_id, name, color) VALUES ($1::uuid, $2::uuid, $3, '#3b82f6') ON CONFLICT (account_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id",
                [ctx.userId, ctx.accountId, name]
              );
              tagId = created.rows[0].id;
              if (tagId) createdTags.set(key, tagId);
            }
            if (!tagId) {
              rowSkippedNames.set(key, name);
              continue;
            }
            await client.query(
              'INSERT INTO app.contact_tags (account_id, contact_id, tag_id) VALUES ($1::uuid, $2::uuid, $3::uuid) ON CONFLICT (contact_id, tag_id) DO NOTHING',
              [ctx.accountId, contactId, tagId]
            );
            rowTags++;
          }
          await client.query('RELEASE SAVEPOINT import_row');
          for (const [key, tagId] of createdTags) tags.set(key, tagId);
          for (const [key, name] of rowSkippedNames)
            skippedNames.set(key, name);
          imported++;
          tagsAssigned += rowTags;
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT import_row');
          await client.query('RELEASE SAVEPOINT import_row');
          failed++;
          failedDetails.push({
            phone: row.phone,
            name: row.name,
            reason: 'Unable to import contact',
          });
        }
      }
      return {
        imported,
        skipped,
        invalidPhone: invalid,
        failed,
        failedDetails,
        tagsAssigned,
        skippedNames: [...skippedNames.values()],
      };
    });
    return NextResponse.json(result);
  } catch (error) {
    return toErrorResponse(error);
  }
}
