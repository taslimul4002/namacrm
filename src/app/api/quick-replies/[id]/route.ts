import { NextResponse } from 'next/server'
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account'
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction'
import { isUuid } from '@/lib/api/v1/pagination'
import {
  resolveQuickReplyPatch,
  type StoredQuickReply,
} from '@/lib/quick-replies/patch'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

function notFound() {
  return NextResponse.json({ error: t('common.notFound') }, { status: 404 })
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  let ctx
  try {
    ctx = await requirePostgresRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })
  }
  if (!isUuid(id)) return notFound()

  try {
    return await withTenantTransaction(ctx, async (client) => {
      const { rows } = await client.query<StoredQuickReply>(
        `SELECT kind, content_text, interactive_payload FROM app.quick_replies
         WHERE id = $1::uuid AND account_id = $2::uuid FOR UPDATE`,
        [id, ctx.accountId],
      )
      const stored = rows[0]
      if (!stored) return notFound()

      const patch = resolveQuickReplyPatch(body, stored)
      if (!patch.ok) return NextResponse.json({ error: patch.error }, { status: 400 })

      const fields = ['title', 'kind', 'content_text', 'interactive_payload'] as const
      const changed = fields.filter((field) => Object.hasOwn(patch.update, field))
      if (changed.length > 0) {
        const values = changed.map((field) => {
          const value = patch.update[field]
          return field === 'interactive_payload' && value != null
            ? JSON.stringify(value)
            : value ?? null
        })
        const assignments = changed.map((field, index) => `${field} = $${index + 3}`)
        await client.query(
          `UPDATE app.quick_replies SET ${assignments.join(', ')}
           WHERE id = $1::uuid AND account_id = $2::uuid`,
          [id, ctx.accountId, ...values],
        )
      }
      return NextResponse.json({ ok: true })
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  let ctx
  try {
    ctx = await requirePostgresRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  if (!isUuid(id)) return notFound()

  try {
    const { rows } = await withTenantTransaction(ctx, (client) =>
      client.query(
        'DELETE FROM app.quick_replies WHERE id = $1::uuid AND account_id = $2::uuid RETURNING id',
        [id, ctx.accountId],
      ),
    )
    return rows.length === 0 ? notFound() : NextResponse.json({ ok: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
