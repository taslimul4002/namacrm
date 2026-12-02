import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePostgresRole: vi.fn(),
  toErrorResponse: vi.fn(() => Response.json({ error: 'failed' }, { status: 500 })),
  withTenantTransaction: vi.fn(),
  query: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: mocks.requirePostgresRole,
  toErrorResponse: mocks.toErrorResponse,
}));
vi.mock('@/lib/postgres/tenant-transaction', () => ({
  withTenantTransaction: mocks.withTenantTransaction,
}));
import { GET } from './route';

beforeEach(() => {
  mocks.requirePostgresRole.mockReset().mockResolvedValue({
    userId: '00000000-0000-0000-0000-000000000001',
    accountId: '10000000-0000-0000-0000-000000000001',
  });
  mocks.query.mockReset().mockResolvedValue({ rows: [{ id: 'conversation', contact: { tags: [] } }] });
  mocks.withTenantTransaction.mockReset().mockImplementation(
    async (_ctx, operation) => operation({ query: mocks.query }),
  );
});

it('reads conversations and contact tags within the authenticated account', async () => {
  const response = await GET(new Request('http://localhost/api/crm/inbox/conversations'));
  expect(response.status).toBe(200);
  expect(mocks.requirePostgresRole).toHaveBeenCalledWith('viewer');
  expect(mocks.query.mock.calls[0][1]).toEqual(['10000000-0000-0000-0000-000000000001', null]);
  await expect(response.json()).resolves.toEqual({
    conversations: [{ id: 'conversation', contact: { tags: [] } }],
  });
});

it('validates and scopes the optional contact filter', async () => {
  const contactId = '20000000-0000-0000-0000-000000000001';
  const response = await GET(new Request(`http://localhost/api/crm/inbox/conversations?contactId=${contactId}`));
  expect(response.status).toBe(200);
  expect(mocks.query.mock.calls[0][1]).toEqual([
    '10000000-0000-0000-0000-000000000001',
    contactId,
  ]);
  expect((await GET(new Request('http://localhost/api/crm/inbox/conversations?contactId=bad'))).status).toBe(400);
});
