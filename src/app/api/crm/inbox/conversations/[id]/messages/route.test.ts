import { beforeEach, describe, expect, it, vi } from 'vitest';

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
const beforeId = '30000000-0000-0000-0000-000000000001';

beforeEach(() => {
  mocks.requirePostgresRole.mockReset().mockResolvedValue(ctx);
  mocks.query.mockReset();
  mocks.withTenantTransaction.mockReset().mockImplementation(
    async (_ctx, operation) => operation({ query: mocks.query }),
  );
});

describe('inbox messages', () => {
  it('uses the authenticated tenant and a stable timestamp/id cursor', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ id }] }).mockResolvedValueOnce({ rows: [{ id: beforeId }] });
    const time = '2026-01-01T12:00:00.000Z';
    const response = await GET(
      new Request(`http://localhost/api/crm/inbox/conversations/${id}/messages?beforeId=${beforeId}&beforeTime=${time}`),
      { params: Promise.resolve({ id }) },
    );
    expect(response.status).toBe(200);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('viewer');
    expect(mocks.query.mock.calls[1][1]).toEqual([ctx.accountId, id, time, beforeId, 200]);
    expect(mocks.query.mock.calls[1][0]).toContain('(created_at, id) <');
    await expect(response.json()).resolves.toEqual({ messages: [{ id: beforeId }], hasOlder: false });
  });

  it('rejects incomplete cursors and hides inaccessible conversations', async () => {
    const bad = await GET(
      new Request(`http://localhost/api/crm/inbox/conversations/${id}/messages?beforeId=${beforeId}`),
      { params: Promise.resolve({ id }) },
    );
    expect(bad.status).toBe(400);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();
    mocks.query.mockResolvedValueOnce({ rows: [] });
    const missing = await GET(
      new Request(`http://localhost/api/crm/inbox/conversations/${id}/messages`),
      { params: Promise.resolve({ id }) },
    );
    expect(missing.status).toBe(404);
    expect(mocks.query).toHaveBeenCalledTimes(1);
  });
});
