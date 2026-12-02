import { beforeEach, expect, it, vi } from 'vitest';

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
import { POST } from './route';
const ctx = {
  userId: '00000000-0000-0000-0000-000000000001',
  accountId: '10000000-0000-0000-0000-000000000001',
};
const params = {
  params: Promise.resolve({ id: '20000000-0000-0000-0000-000000000001' }),
};
beforeEach(() => {
  mocks.role.mockReset().mockResolvedValue(ctx);
  mocks.query
    .mockReset()
    .mockResolvedValue({ rowCount: 1, rows: [{ id: 'note' }] });
  mocks.transaction
    .mockReset()
    .mockImplementation((_ctx, fn) => fn({ query: mocks.query }));
});
it('attributes a note to the verified user and account, not the request body', async () => {
  const response = await POST(
    new Request('http://localhost', {
      method: 'POST',
      body: JSON.stringify({
        text: ' note ',
        userId: 'other',
        accountId: 'other',
      }),
    }),
    params
  );
  expect(response.status).toBe(201);
  expect(mocks.role).toHaveBeenCalledWith('agent');
  expect(mocks.query.mock.calls[0][1].slice(0, 3)).toEqual([
    ctx.accountId,
    ctx.userId,
    'note',
  ]);
  expect(mocks.query.mock.calls[0][0]).toContain('FROM app.contacts');
});
