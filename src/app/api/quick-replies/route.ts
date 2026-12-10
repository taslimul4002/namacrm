import { NextResponse } from 'next/server'
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account'
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction'
import { validateInteractivePayload } from '@/lib/whatsapp/interactive'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

export async function GET() {
  try {
    const ctx = await requirePostgresRole('viewer')
    const { rows } = await withTenantTransaction(ctx, (client) =>
      client.query(
        'SELECT * FROM app.quick_replies WHERE account_id = $1::uuid ORDER BY created_at DESC, id',
        [ctx.accountId],
      ),
    )
    return NextResponse.json({ quick_replies: rows })
  } catch (err) {
    return toErrorResponse(err)
  }
}

export async function POST(request: Request) {
  let ctx
  try {
    ctx = await requirePostgresRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }

  const body = await request.json().catch(() => null)
  if (!body) return NextResponse.json({ error: t('common.invalidJson') }, { status: 400 })

  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const kind = body.kind === 'interactive' ? 'interactive' : 'text'
  if (!title) {
    return NextResponse.json({ error: t('quickReplies.titleRequired') }, { status: 400 })
  }

  let content_text: string | null = null
  let interactive_payload: unknown = null

  if (kind === 'interactive') {
    const result = validateInteractivePayload(body.interactive_payload)
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 })
    }
    interactive_payload = body.interactive_payload
  } else {
    const text = typeof body.content_text === 'string' ? body.content_text : ''
    if (!text.trim()) {
      return NextResponse.json(
        { error: t('quickReplies.contentTextRequired') },
        { status: 400 },
      )
    }
    content_text = text
  }

  try {
    const { rows } = await withTenantTransaction(ctx, (client) =>
      client.query(
        `INSERT INTO app.quick_replies
          (account_id, user_id, title, kind, content_text, interactive_payload)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::jsonb)
         RETURNING *`,
        [ctx.accountId, ctx.userId, title, kind, content_text,
          interactive_payload === null ? null : JSON.stringify(interactive_payload)],
      ),
    )
    return NextResponse.json({ quick_reply: rows[0] }, { status: 201 })
  } catch (err) {
    return toErrorResponse(err)
  }
}
