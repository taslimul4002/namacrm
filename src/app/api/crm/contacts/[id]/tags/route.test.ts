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
const id = '20000000-0000-0000-0000-000000000001';
const tagId = '30000000-0000-0000-0000-000000000001';
const params = { params: Promise.resolve({ id }) };
beforeEach(() => {
  mocks.role.mockReset().mockResolvedValue(ctx);
  mocks.query.mockReset();
  mocks.transaction
    .mockReset()
    .mockImplementation((_ctx, fn) => fn({ query: mocks.query }));
});
it('does not link a tag outside the tenant', async () => {
  mocks.query.mockResolvedValueOnce({ rows: [{ contact: true, tag: false }] });
  const response = await POST(
    new Request('http://localhost', {
      method: 'POST',
      body: JSON.stringify({ tag_id: tagId }),
    }),
    params
  );
  expect(response.status).toBe(404);
  expect(mocks.role).toHaveBeenCalledWith('agent');
  expect(mocks.query).toHaveBeenCalledOnce();
});
it('treats a duplicate tag link as a no-op', async () => {
  mocks.query
    .mockResolvedValueOnce({ rows: [{ contact: true, tag: true }] })
    .mockResolvedValueOnce({ rowCount: 0 });
  const response = await POST(
    new Request('http://localhost', {
      method: 'POST',
      body: JSON.stringify({ tag_id: tagId }),
    }),
    params
  );
  expect(await response.json()).toMatchObject({ ok: true, added: false });
  expect(mocks.query.mock.calls[1][1]).toEqual([ctx.accountId, id, tagId]);
});
