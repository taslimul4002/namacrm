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

const ctx = { userId: '00000000-0000-0000-0000-000000000001', accountId: '10000000-0000-0000-0000-000000000001' };
const id = '20000000-0000-0000-0000-000000000001';
const route = { params: Promise.resolve({ id }) };

beforeEach(() => {
  mocks.requirePostgresRole.mockReset().mockResolvedValue(ctx);
  mocks.query.mockReset();
  mocks.withTenantTransaction.mockReset().mockImplementation(
    async (_ctx, operation) => operation({ query: mocks.query }),
  );
});

it('loads only reactions belonging to the authenticated conversation', async () => {
  mocks.query.mockResolvedValueOnce({ rows: [{ id }] }).mockResolvedValueOnce({ rows: [{ emoji: '👍' }] });
  const response = await GET(new Request('http://localhost'), route);
  expect(mocks.requirePostgresRole).toHaveBeenCalledWith('viewer');
  expect(mocks.query.mock.calls[1][1]).toEqual([ctx.accountId, id]);
  await expect(response.json()).resolves.toEqual({ reactions: [{ emoji: '👍' }] });
});

it('returns 404 without reading reactions when the conversation is inaccessible', async () => {
  mocks.query.mockResolvedValueOnce({ rows: [] });
  expect((await GET(new Request('http://localhost'), route)).status).toBe(404);
  expect(mocks.query).toHaveBeenCalledTimes(1);
});
