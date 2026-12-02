import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePostgresRole: vi.fn(),
  toErrorResponse: vi.fn((error: unknown) =>
    Response.json({ error: String(error) }, { status: 500 })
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

import { PATCH as markRead } from './[id]/route';
import { GET as getNotifications } from './route';
import { PATCH as markAllRead } from './read-all/route';
import { GET as getUnreadCount } from './unread-count/route';

const context = {
  userId: '00000000-0000-0000-0000-000000000001',
  accountId: '10000000-0000-0000-0000-000000000001',
  role: 'viewer',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requirePostgresRole.mockResolvedValue(context);
  mocks.withTenantTransaction.mockImplementation(async (_context, operation) =>
    operation({ query: mocks.query })
  );
  mocks.query.mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('notification APIs', () => {
  it('lists only the authenticated recipient notifications', async () => {
    const notifications = [{ id: 'notification-id', user_id: context.userId }];
    mocks.query.mockResolvedValueOnce({ rows: notifications });

    const response = await getNotifications();

    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('viewer');
    expect(mocks.withTenantTransaction).toHaveBeenCalledWith(
      context,
      expect.any(Function)
    );
    expect(mocks.query).toHaveBeenCalledWith(
      'SELECT * FROM app.list_my_notifications()'
    );
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    await expect(response.json()).resolves.toEqual({ notifications });
  });

  it('counts unread rows using the authenticated account and user', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ count: 3 }] });

    const response = await getUnreadCount();

    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('read_at IS NULL'),
      [context.accountId, context.userId]
    );
    await expect(response.json()).resolves.toEqual({ count: 3 });
  });

  it('marks a notification read only for its authenticated recipient', async () => {
    mocks.query.mockResolvedValueOnce({
      rows: [{ id: '20000000-0000-0000-0000-000000000001' }],
    });

    const response = await markRead(new Request('http://localhost'), {
      params: Promise.resolve({ id: '20000000-0000-0000-0000-000000000001' }),
    });

    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('user_id = $3::uuid'),
      [
        '20000000-0000-0000-0000-000000000001',
        context.accountId,
        context.userId,
      ]
    );
    await expect(response.json()).resolves.toEqual({ ok: true });
  });

  it('rejects malformed notification IDs without querying', async () => {
    const response = await markRead(new Request('http://localhost'), {
      params: Promise.resolve({ id: 'not-a-uuid' }),
    });

    expect(response.status).toBe(404);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();
  });

  it('marks all unread notifications for only the authenticated recipient', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [], rowCount: 2 });

    const response = await markAllRead();

    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('user_id = $2::uuid'),
      [context.accountId, context.userId]
    );
    await expect(response.json()).resolves.toEqual({ updated: 2 });
  });
});
