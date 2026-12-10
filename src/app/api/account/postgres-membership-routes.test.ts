import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  role: 'owner',
  query: vi.fn(),
  sendInvitationEmail: vi.fn(),
}))

vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: vi.fn(async (min: string) => {
    if (h.role === 'viewer' || (min === 'owner' && h.role !== 'owner')) {
      throw new Error('forbidden')
    }
    return { userId: 'user-1', accountId: 'account-1', account: { name: 'Account' } }
  }),
  toErrorResponse: vi.fn(() => Response.json({ error: 'forbidden' }, { status: 403 })),
}))
vi.mock('@/lib/auth/origin', () => ({ hasTrustedRequestOrigin: () => true }))
vi.mock('@/lib/postgres/auth-pool', () => ({ getAuthPool: () => ({ query: h.query }) }))
vi.mock('@/lib/auth/mailer', () => ({
  getCanonicalAppUrl: () => 'http://localhost:3000',
  sendInvitationEmail: h.sendInvitationEmail,
}))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  RATE_LIMITS: { adminAction: {} },
}))

import { requirePostgresRole } from '@/lib/auth/account'
import { GET as listInvitations, POST as createInvitation } from './invitations/route'
import { DELETE as revokeInvitation } from './invitations/[id]/route'
import { DELETE as removeMember, PATCH as updateMember } from './members/[userId]/route'
import { POST as transferOwnership } from './transfer-ownership/route'

const id = '3f2b8c1e-9a4d-4e2f-b6a1-0c9d8e7f6a5b'
const request = (body: object) => new Request('http://localhost', {
  method: 'POST',
  body: JSON.stringify(body),
})

beforeEach(() => {
  vi.clearAllMocks()
  h.role = 'owner'
  h.query.mockResolvedValue({ rows: [{ id, revoked: true, remove_account_member: id }] })
  h.sendInvitationEmail.mockResolvedValue(undefined)
})

describe('PostgreSQL membership routes', () => {
  it('uses PostgreSQL account authorization for invitations and membership changes', async () => {
    expect((await listInvitations()).status).toBe(200)
    expect((await createInvitation(request({ email: 'member@example.test', role: 'agent' }))).status).toBe(201)
    expect((await revokeInvitation(request({}), { params: Promise.resolve({ id }) })).status).toBe(200)
    expect((await updateMember(request({ role: 'agent' }), { params: Promise.resolve({ userId: id }) })).status).toBe(200)
    expect((await removeMember(request({}), { params: Promise.resolve({ userId: id }) })).status).toBe(200)
    expect((await transferOwnership(request({ newOwnerUserId: id }))).status).toBe(200)
    expect(vi.mocked(requirePostgresRole).mock.calls.map(([role]) => role))
      .toEqual(['admin', 'admin', 'admin', 'admin', 'admin', 'owner'])
    expect(h.query).toHaveBeenCalledTimes(6)
  })

  it('rejects a viewer before executing membership operations', async () => {
    h.role = 'viewer'
    expect((await listInvitations()).status).toBe(403)
    expect((await transferOwnership(request({ newOwnerUserId: id }))).status).toBe(403)
    expect(h.query).not.toHaveBeenCalled()
  })
})
