import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  role: vi.fn(),
  transaction: vi.fn(),
  query: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: mocks.role,
  toErrorResponse: () => Response.json({ error: 'failed' }, { status: 500 }),
}));
vi.mock('@/lib/postgres/tenant-transaction', () => ({
  withTenantTransaction: mocks.transaction,
}));
import { GET } from './route';

it('counts catalog items within the authenticated viewer tenant', async () => {
  const ctx = { accountId: 'account', userId: 'user' };
  mocks.role.mockResolvedValue(ctx);
  mocks.query.mockResolvedValue({ rows: [{ tags: 2, customFields: 3 }] });
  mocks.transaction.mockImplementation((_ctx, fn) =>
    fn({ query: mocks.query })
  );
  const response = await GET();
  expect(mocks.role).toHaveBeenCalledWith('viewer');
  expect(mocks.transaction).toHaveBeenCalledWith(ctx, expect.any(Function));
  expect(await response.json()).toEqual({ tags: 2, customFields: 3 });
});
