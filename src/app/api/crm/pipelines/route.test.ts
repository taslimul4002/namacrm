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

import { GET, POST } from './route';

const ctx = { userId: 'user-a', accountId: 'account-a' };
const request = (body: unknown) =>
  new Request('http://localhost/api/crm/pipelines', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requirePostgresRole.mockResolvedValue(ctx);
  mocks.withTenantTransaction.mockImplementation(async (_ctx, operation) =>
    operation({ query: mocks.query })
  );
  mocks.query.mockReset();
});

describe('/api/crm/pipelines', () => {
  it('reads both resources in the authenticated viewer transaction', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ id: 'p' }] })
      .mockResolvedValueOnce({ rows: [{ id: 's' }] });
    const response = await GET();
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('viewer');
    expect(mocks.withTenantTransaction).toHaveBeenCalledWith(ctx, expect.any(Function));
    await expect(response.json()).resolves.toEqual({
      pipelines: [{ id: 'p' }], stages: [{ id: 's' }],
    });
  });

  it('creates localized stages atomically using only session identity', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'p' }] })
      .mockResolvedValue({ rows: [] });
    const response = await POST(request({
      name: ' Sales ', account_id: 'attacker', user_id: 'attacker',
      stages: [{ name: ' Lead ', color: '#123abc' }],
    }));
    expect(response.status).toBe(201);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('admin');
    expect(mocks.query.mock.calls[1][1]).toEqual(['account-a', 'user-a', 'Sales']);
    expect(mocks.query.mock.calls[2][1]).toEqual(['account-a', 'p', 'Lead', '#123abc', 0]);
  });

  it('serializes seeding and returns an existing pipeline without inserting', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'existing' }] });
    const response = await POST(request({
      seed: true, name: 'Sales', stages: [{ name: 'Lead', color: '#123abc' }],
    }));
    expect(response.status).toBe(200);
    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(mocks.query.mock.calls[0][1]).toEqual(['pipeline-seed:account-a']);
    await expect(response.json()).resolves.toEqual({ pipeline: { id: 'existing' }, created: false });
  });

  it('rejects invalid stages before opening a transaction', async () => {
    const response = await POST(request({
      name: 'Sales', stages: [{ name: 'Lead', color: 'red' }],
    }));
    expect(response.status).toBe(400);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();
  });

  it('does not open a transaction when authorization fails', async () => {
    mocks.requirePostgresRole.mockRejectedValueOnce(new Error('forbidden'));
    mocks.toErrorResponse.mockReturnValueOnce(
      Response.json({ error: 'forbidden' }, { status: 403 })
    );
    const response = await POST(request({
      name: 'Sales', stages: [{ name: 'Lead', color: '#123abc' }],
    }));
    expect(response.status).toBe(403);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();
  });
});
