import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePostgresRole: vi.fn(),
  toErrorResponse: vi.fn(() => Response.json({ error: 'failed' }, { status: 500 })),
  withTenantTransaction: vi.fn(),
  query: vi.fn(),
  members: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: mocks.requirePostgresRole,
  toErrorResponse: mocks.toErrorResponse,
}));
vi.mock('@/lib/postgres/tenant-transaction', () => ({
  withTenantTransaction: mocks.withTenantTransaction,
}));
vi.mock('@/lib/postgres/auth-pool', () => ({
  getAuthPool: () => ({ query: mocks.members }),
}));

import { GET, POST } from './route';
const id = '10000000-0000-0000-0000-000000000001';
const stage = '20000000-0000-0000-0000-000000000001';
const ctx = { userId: 'user', accountId: 'account' };
const post = (body: unknown) => POST(new Request('http://localhost/api/crm/pipelines/data', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.requirePostgresRole.mockResolvedValue(ctx);
  mocks.withTenantTransaction.mockImplementation(async (_ctx, operation) => operation({ query: mocks.query }));
  mocks.query.mockReset();
  mocks.members.mockResolvedValue({ rows: [] });
});

describe('pipeline data routes', () => {
  it('scopes deal reads to the authenticated tenant and enriches assignee names', async () => {
    mocks.query.mockResolvedValue({ rows: [{ id, value: '12.5', assigned_to: 'member' }] });
    mocks.members.mockResolvedValue({ rows: [{ user_id: 'member', full_name: 'Ada' }] });
    const response = await GET(new Request(`http://localhost/api/crm/pipelines/data?pipelineId=${id}`));
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('viewer');
    expect(mocks.withTenantTransaction).toHaveBeenCalledWith(ctx, expect.any(Function));
    expect(mocks.query.mock.calls[0][1]).toEqual([id, null]);
    expect(await response.json()).toMatchObject({ deals: [{ value: 12.5, assignee: { full_name: 'Ada' } }] });
  });

  it('uses the session tenant and agent role when creating a deal', async () => {
    mocks.query.mockResolvedValue({ rows: [{ id }] });
    const response = await post({ action: 'createDeal', account_id: 'forged', fields: {
      title: 'Sale', pipeline_id: id, stage_id: stage, contact_id: id, value: 42,
    } });
    expect(response.status).toBe(201);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('agent');
    expect(mocks.query.mock.calls[0][1]).toEqual(['account', 'user', 'Sale', id, stage, id, 42]);
  });

  it('rejects arbitrary field names before executing SQL', async () => {
    const response = await post({ action: 'updateDeal', id, fields: { account_id: id } });
    expect(response.status).toBe(400);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();
  });

  it('requires admin for stages and reports foreign-key conflicts', async () => {
    mocks.query.mockRejectedValue({ code: '23503' });
    const response = await post({ action: 'deleteStage', id });
    expect(response.status).toBe(409);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('admin');
  });

  it('rejects cross-pipeline moves when the database enforces the composite foreign key', async () => {
    mocks.query.mockRejectedValue({ code: '23503' });
    const response = await post({ action: 'updateDeal', id, fields: { stage_id: stage } });
    expect(response.status).toBe(409);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('agent');
  });
});
