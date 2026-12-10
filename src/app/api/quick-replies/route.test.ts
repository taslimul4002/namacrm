import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  query: vi.fn<(sql: string, values: unknown[]) => Promise<{ rows: { id: string }[] }>>(
    async () => ({ rows: [{ id: 'reply-1' }] }),
  ),
  transaction: vi.fn(async (_ctx: unknown, operation: (client: unknown) => unknown) =>
    operation({ query: h.query })),
}))

vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: vi.fn(async () => ({ accountId: 'account-1', userId: 'user-1' })),
  toErrorResponse: vi.fn(() => Response.json({ error: 'failed' }, { status: 500 })),
}))

vi.mock('@/lib/postgres/tenant-transaction', () => ({
  withTenantTransaction: h.transaction,
}))

import { requirePostgresRole } from '@/lib/auth/account'
import { GET, POST } from './route'

beforeEach(() => vi.clearAllMocks())

describe('/api/quick-replies', () => {
  it('lists only the current account for a viewer', async () => {
    const response = await GET()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ quick_replies: [{ id: 'reply-1' }] })
    expect(requirePostgresRole).toHaveBeenCalledWith('viewer')
    expect(h.query.mock.calls[0][1]).toEqual(['account-1'])
  })

  it('creates a text reply for the authenticated agent and account', async () => {
    const response = await POST(new Request('http://localhost/api/quick-replies', {
      method: 'POST',
      body: JSON.stringify({ title: ' Hello ', kind: 'text', content_text: 'Hi' }),
    }))
    expect(response.status).toBe(201)
    expect(requirePostgresRole).toHaveBeenCalledWith('agent')
    expect(h.query.mock.calls[0][1]).toEqual(['account-1', 'user-1', 'Hello', 'text', 'Hi', null])
  })

  it('does not insert invalid text', async () => {
    const response = await POST(new Request('http://localhost/api/quick-replies', {
      method: 'POST',
      body: JSON.stringify({ title: 'Hello', content_text: ' ' }),
    }))
    expect(response.status).toBe(400)
    expect(h.transaction).not.toHaveBeenCalled()
  })

  it('stores interactive content as JSON', async () => {
    const payload = { kind: 'buttons', body: 'Pick one', buttons: [{ id: 'yes', title: 'Yes' }] }
    const response = await POST(new Request('http://localhost/api/quick-replies', {
      method: 'POST',
      body: JSON.stringify({ title: 'Choose', kind: 'interactive', interactive_payload: payload }),
    }))
    expect(response.status).toBe(201)
    expect(h.query.mock.calls[0][1]).toEqual([
      'account-1', 'user-1', 'Choose', 'interactive', null, JSON.stringify(payload),
    ])
  })

  it('surfaces database failures', async () => {
    h.query.mockRejectedValueOnce(new Error('database unavailable'))
    expect((await GET()).status).toBe(500)
  })
})
