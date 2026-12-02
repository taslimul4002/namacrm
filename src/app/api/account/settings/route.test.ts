import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePostgresRole: vi.fn(),
  toErrorResponse: vi.fn((error: unknown) =>
    Response.json({ error: String(error) }, { status: 500 })
  ),
  withTenantTransaction: vi.fn(),
  query: vi.fn(),
  checkRateLimit: vi.fn(),
  rateLimitResponse: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: mocks.requirePostgresRole,
  toErrorResponse: mocks.toErrorResponse,
}));
vi.mock('@/lib/postgres/tenant-transaction', () => ({
  withTenantTransaction: mocks.withTenantTransaction,
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: mocks.checkRateLimit,
  rateLimitResponse: mocks.rateLimitResponse,
  RATE_LIMITS: { adminAction: { limit: 10, windowMs: 60_000 } },
}));

const { PATCH } = await import('./route');

const context = {
  userId: '00000000-0000-0000-0000-000000000001',
  accountId: '10000000-0000-0000-0000-000000000001',
  role: 'admin',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requirePostgresRole.mockResolvedValue(context);
  mocks.checkRateLimit.mockReturnValue({ success: true });
  mocks.query.mockResolvedValue({
    rows: [{ default_currency: 'USD', reply_target_minutes: 30 }],
  });
  mocks.withTenantTransaction.mockImplementation(async (_context, operation) =>
    operation({ query: mocks.query })
  );
});

describe('PATCH /api/account/settings', () => {
  it('rejects invalid settings before issuing an account update', async () => {
    const response = await PATCH(
      new Request('http://localhost/api/account/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reply_target_minutes: 0 }),
      })
    );

    expect(response.status).toBe(400);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();
  });

  it('uses the authenticated account context for a valid update', async () => {
    const response = await PATCH(
      new Request('http://localhost/api/account/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reply_target_minutes: 30 }),
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('admin');
    expect(mocks.withTenantTransaction).toHaveBeenCalledWith(
      context,
      expect.any(Function)
    );
    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE app.accounts'),
      [context.accountId, null, 30]
    );
  });
});
