import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePostgresRole: vi.fn(),
  toErrorResponse: vi.fn(() => Response.json({ error: 'forbidden' }, { status: 403 })),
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

import { PATCH } from './route';

const ctx = {
  userId: '00000000-0000-0000-0000-000000000001',
  accountId: '10000000-0000-0000-0000-000000000001',
};
const id = '20000000-0000-0000-0000-000000000001';
const agent = '00000000-0000-0000-0000-000000000002';

function patch(body: unknown) {
  return PATCH(
    new Request('http://localhost/api/crm/inbox/conversations/' + id, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

beforeEach(() => {
  mocks.requirePostgresRole.mockReset().mockResolvedValue(ctx);
  mocks.query.mockReset();
  mocks.withTenantTransaction.mockReset().mockImplementation(
    async (_ctx, operation) => operation({ query: mocks.query }),
  );
});

describe('inbox conversation mutation', () => {
  it('updates assignment only after account-scoped membership validation', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id }] })
      .mockResolvedValueOnce({ rows: [{}] })
      .mockResolvedValueOnce({ rows: [{ id, assigned_agent_id: agent }] });

    const response = await patch({ assigned_agent_id: agent });
    expect(response.status).toBe(200);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('agent');
    expect(mocks.withTenantTransaction).toHaveBeenCalledWith(ctx, expect.any(Function));
    expect(mocks.query.mock.calls[1][1]).toEqual([ctx.accountId, agent]);
    expect(mocks.query.mock.calls[2][1]).toEqual([ctx.accountId, id, agent]);
    await expect(response.json()).resolves.toMatchObject({
      conversation: { assigned_agent_id: agent },
    });
  });

  it('rejects a nonmember without updating the conversation', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id }] })
      .mockResolvedValueOnce({ rows: [] });
    expect((await patch({ assigned_agent_id: agent })).status).toBe(409);
    expect(mocks.query).toHaveBeenCalledTimes(2);
  });

  it('rejects arbitrary fields and never attempts a cross-account update', async () => {
    expect((await patch({ account_id: ctx.accountId })).status).toBe(400);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();
    mocks.query.mockResolvedValueOnce({ rows: [] });
    expect((await patch({ status: 'closed' })).status).toBe(404);
    expect(mocks.query).toHaveBeenCalledTimes(1);
    expect(mocks.query.mock.calls[0][1]).toEqual([ctx.accountId, id]);
  });

  it('does not access data when the role check fails', async () => {
    mocks.requirePostgresRole.mockRejectedValueOnce(new Error('forbidden'));
    expect((await patch({ unread_count: 0 })).status).toBe(403);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();
  });
});
