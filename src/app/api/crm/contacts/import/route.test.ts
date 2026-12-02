import { beforeEach, describe, expect, it, vi } from 'vitest';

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
  role: 'agent',
};
const request = (rows: unknown[]) =>
  new Request('http://localhost/api/crm/contacts/import', {
    method: 'POST',
    body: JSON.stringify({ rows }),
  });

beforeEach(() => {
  mocks.role.mockReset().mockResolvedValue(ctx);
  mocks.query.mockReset();
  mocks.transaction
    .mockReset()
    .mockImplementation((_ctx, fn) => fn({ query: mocks.query }));
});

describe('contact import', () => {
  it('deduplicates and never lets an agent create missing tags or supply ownership', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [{ id: 'existing-tag', name: 'Lead' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'contact' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] });
    const response = await POST(
      request([
        {
          phone: '+14155550101',
          tagNames: ['lead', 'Missing'],
          accountId: 'attacker',
        },
        { phone: '+1 415 555 0101', tagNames: [] },
        { phone: '123', tagNames: [] },
      ])
    );
    expect(response.status).toBe(200);
    expect(mocks.role).toHaveBeenCalledWith('agent');
    expect(mocks.transaction).toHaveBeenCalledWith(ctx, expect.any(Function));
    expect(
      mocks.query.mock.calls.some(([sql]) =>
        sql.includes('INSERT INTO app.tags')
      )
    ).toBe(false);
    expect(mocks.query.mock.calls[2][1].slice(0, 2)).toEqual([
      ctx.userId,
      ctx.accountId,
    ]);
    expect(await response.json()).toMatchObject({
      imported: 1,
      skipped: 1,
      invalidPhone: 1,
      tagsAssigned: 1,
      skippedNames: ['Missing'],
    });
  });

  it('counts unique-index races as skipped without assigning tags', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [] });
    const response = await POST(
      request([{ phone: '+14155550101', tagNames: ['New'] }])
    );
    expect(await response.json()).toMatchObject({
      imported: 0,
      skipped: 1,
      tagsAssigned: 0,
    });
    expect(
      mocks.query.mock.calls.some(([sql]) =>
        sql.includes('INSERT INTO app.tags')
      )
    ).toBe(false);
  });

  it('reports an oversized row without blocking other rows', async () => {
    mocks.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'contact' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] });
    const response = await POST(
      request([
        { phone: '+14155550101', name: 'x'.repeat(201), tagNames: [] },
        { phone: '+14155550102', tagNames: [] },
      ])
    );
    expect(await response.json()).toMatchObject({
      imported: 1,
      failed: 1,
      failedDetails: [{ phone: '+14155550101' }],
    });
  });
});
