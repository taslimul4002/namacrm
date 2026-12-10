import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  queries: [] as Array<{ sql: string; values: unknown[] }>,
}))

vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: vi.fn(async () => ({ accountId: 'acc-1', userId: 'user-1' })),
  toErrorResponse: vi.fn(() => Response.json({ error: 'failed' }, { status: 500 })),
}))

vi.mock('@/lib/postgres/tenant-transaction', () => ({
  withTenantTransaction: async (_ctx: unknown, operation: (client: unknown) => unknown) =>
    operation({
      query: async (sql: string, values: unknown[]) => {
        h.queries.push({ sql, values })
        if (sql.startsWith('SELECT') || sql.startsWith('DELETE')) {
          return { rows: h.row ? [h.row] : [] }
        }
        return { rows: [] }
      },
    }),
}))

import { DELETE, PATCH } from './route'
import { requirePostgresRole } from '@/lib/auth/account'

const ID = '3f2b8c1e-9a4d-4e2f-b6a1-0c9d8e7f6a5b'
const params = (id = ID) => ({ params: Promise.resolve({ id }) })

function patch(body: unknown) {
  return new Request(`http://localhost/api/quick-replies/${ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  h.row = { kind: 'text', content_text: 'Hi', interactive_payload: null }
  h.queries = []
  vi.clearAllMocks()
})

describe('/api/quick-replies/[id]', () => {
  it('returns 404 for a quick reply outside the account or missing', async () => {
    h.row = null
    expect((await PATCH(patch({ title: 'x' }), params())).status).toBe(404)
    expect(h.queries).toHaveLength(1)
    expect(h.queries[0].values).toEqual([ID, 'acc-1'])
  })

  it('returns 404 for a non-UUID id without querying', async () => {
    expect((await PATCH(patch({ title: 'x' }), params('nope'))).status).toBe(404)
    expect(h.queries).toHaveLength(0)
  })

  it('rejects emptying a text snippet', async () => {
    expect((await PATCH(patch({ content_text: '' }), params())).status).toBe(400)
    expect(h.queries).toHaveLength(1)
  })

  it('locks and updates the account-scoped row with an agent role', async () => {
    expect((await PATCH(patch({ content_text: 'Hello' }), params())).status).toBe(200)
    expect(requirePostgresRole).toHaveBeenCalledWith('agent')
    expect(h.queries[0].sql).toContain('FOR UPDATE')
    expect(h.queries[1].values).toEqual([ID, 'acc-1', 'Hello'])
  })

  it('switches to interactive content in one update', async () => {
    const payload = { kind: 'buttons', body: 'Pick one', buttons: [{ id: 'yes', title: 'Yes' }] }
    expect((await PATCH(patch({ kind: 'interactive', interactive_payload: payload }), params())).status).toBe(200)
    expect(h.queries[1].values).toEqual([ID, 'acc-1', 'interactive', null, JSON.stringify(payload)])
  })

  it('returns 404 when deleting a missing row', async () => {
    h.row = null
    expect((await DELETE(new Request('http://localhost'), params())).status).toBe(404)
  })

  it('deletes only from the current account', async () => {
    expect((await DELETE(new Request('http://localhost'), params())).status).toBe(200)
    expect(h.queries[0].values).toEqual([ID, 'acc-1'])
    expect(requirePostgresRole).toHaveBeenCalledWith('agent')
  })
})
