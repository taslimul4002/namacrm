import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePostgresRole: vi.fn(),
  toErrorResponse: vi.fn(() =>
    Response.json({ error: 'request failed' }, { status: 500 })
  ),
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
  role: 'agent',
};
const params = {
  params: Promise.resolve({ id: '20000000-0000-0000-0000-000000000001' }),
};

beforeEach(() => {
  mocks.requirePostgresRole.mockReset().mockResolvedValue(ctx);
  mocks.toErrorResponse.mockClear();
  mocks.withTenantTransaction.mockReset();
  mocks.query.mockReset();
  mocks.withTenantTransaction.mockImplementation(async (_identity, operation) =>
    operation({ query: mocks.query })
  );
});

describe('/api/crm/contacts/[id]', () => {
  it('updates a contact and applies tag replacement in the same tenant transaction', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ phone: '+14155550101' }] })
      .mockResolvedValueOnce({
        rows: [{ id: '20000000-0000-0000-0000-000000000001' }],
      })
      .mockResolvedValueOnce({ rowCount: 0, rows: [] });

    const response = await PATCH(
      new Request('http://localhost/api/crm/contacts/contact', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Updated', tagIds: [] }),
      }),
      params
    );

    expect(response.status).toBe(200);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('agent');
    expect(mocks.withTenantTransaction).toHaveBeenCalledWith(
      ctx,
      expect.any(Function)
    );
    expect(mocks.query.mock.calls[2][0]).toContain(
      'DELETE FROM app.contact_tags'
    );
    await expect(response.json()).resolves.toEqual({
      contact: { id: '20000000-0000-0000-0000-000000000001' },
    });
  });

  it('rejects a changed phone without a country code before updating', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ phone: '+14155550101' }] });

    const response = await PATCH(
      new Request('http://localhost/api/crm/contacts/contact', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '4155550101' }),
      }),
      params
    );

    expect(response.status).toBe(400);
    expect(mocks.query).toHaveBeenCalledOnce();
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining('country code'),
    });
  });
});
