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

import { GET, POST } from './route';

const ctx = {
  userId: '00000000-0000-0000-0000-000000000001',
  accountId: '10000000-0000-0000-0000-000000000001',
  role: 'owner',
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

describe('/api/crm/contacts', () => {
  it('uses the authenticated tenant transaction for paged and tag-filtered reads', async () => {
    mocks.query.mockImplementation((sql: string) => {
      if (sql.includes('count(*)')) {
        return Promise.resolve({ rows: [{ total_count: '1' }] });
      }
      return Promise.resolve({ rows: [{ id: 'contact-1', tags: [] }] });
    });

    const response = await GET(
      new Request(
        'http://localhost/api/crm/contacts?page=2&pageSize=10&search=Ada&tagIds=20000000-0000-0000-0000-000000000001'
      )
    );

    expect(response.status).toBe(200);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('viewer');
    expect(mocks.withTenantTransaction).toHaveBeenCalledWith(
      ctx,
      expect.any(Function)
    );
    const pageQuery = mocks.query.mock.calls.find(([sql]) =>
      sql.includes('LIMIT $3 OFFSET $4')
    );
    expect(pageQuery?.[1]).toEqual([
      '%Ada%',
      ['20000000-0000-0000-0000-000000000001'],
      10,
      20,
    ]);
    await expect(response.json()).resolves.toMatchObject({
      contacts: [{ id: 'contact-1' }],
      totalCount: 1,
    });
  });

  it('creates a contact using the session identity and atomically links tags', async () => {
    const contact = { id: 'contact-1', user_id: ctx.userId };
    mocks.query
      .mockResolvedValueOnce({ rows: [contact] })
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ tag_id: 'tag-1' }] });

    const response = await POST(
      new Request('http://localhost/api/crm/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: '+14155550123',
          tagIds: ['20000000-0000-0000-0000-000000000001'],
          user_id: '20000000-0000-0000-0000-000000000001',
          account_id: '20000000-0000-0000-0000-000000000002',
        }),
      })
    );

    expect(response.status).toBe(201);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('agent');
    expect(mocks.query.mock.calls[0][1]).toEqual([
      ctx.userId,
      ctx.accountId,
      '+14155550123',
      '',
      '',
      '',
    ]);
    expect(mocks.query.mock.calls[1][1][0]).toBe(ctx.accountId);
    await expect(response.json()).resolves.toEqual({ contact });
  });

  it('rejects invalid pagination and malformed phone numbers', async () => {
    const invalidPage = await GET(
      new Request('http://localhost/api/crm/contacts?page=-1')
    );
    const invalidPhone = await POST(
      new Request('http://localhost/api/crm/contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '4155550123' }),
      })
    );

    expect(invalidPage.status).toBe(400);
    expect(invalidPhone.status).toBe(400);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();
  });
});
