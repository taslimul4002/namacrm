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

const context = {
  userId: '00000000-0000-0000-0000-000000000001',
  accountId: '10000000-0000-0000-0000-000000000001',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requirePostgresRole.mockResolvedValue(context);
  mocks.withTenantTransaction.mockImplementation(async (_context, operation) =>
    operation({ query: mocks.query }),
  );
  mocks.query.mockResolvedValue({ rows: [] });
});

describe('account presence API', () => {
  it('reads only the authenticated account presence rows', async () => {
    const presence = [{ user_id: context.userId, status: 'online' }];
    mocks.query.mockResolvedValueOnce({ rows: presence });

    const response = await GET();

    expect(mocks.withTenantTransaction).toHaveBeenCalledWith(
      context,
      expect.any(Function),
    );
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('WHERE account_id = $1::uuid'),
      [context.accountId],
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({ presence });
  });

  it('writes heartbeat state for the authenticated user only', async () => {
    const presence = {
      user_id: context.userId,
      status: 'away',
      last_seen_at: '2026-01-01T12:00:00Z',
    };
    mocks.query.mockResolvedValueOnce({ rows: [presence] });
    const response = await POST(
      new Request('http://localhost/api/account/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'away' }),
      }),
    );

    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('ON CONFLICT (account_id, user_id)'),
      [context.accountId, context.userId, 'away'],
    );
    await expect(response.json()).resolves.toEqual({ presence });
  });

  it('rejects invalid client statuses before writing', async () => {
    const response = await POST(
      new Request('http://localhost/api/account/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'offline' }),
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();
  });
});
