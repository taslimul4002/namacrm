import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePostgresRole: vi.fn(),
  toErrorResponse: vi.fn(() => Response.json({ error: 'Forbidden' }, { status: 403 })),
  withTenantTransaction: vi.fn(),
  query: vi.fn(),
  checkRateLimit: vi.fn(),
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
  rateLimitResponse: () => Response.json({}, { status: 429 }),
  RATE_LIMITS: { whatsappAdmin: {} },
}));

import { GET, PATCH } from './route';

const context = { accountId: 'account-1', userId: 'user-1', role: 'admin' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requirePostgresRole.mockResolvedValue(context);
  mocks.checkRateLimit.mockReturnValue({ success: true });
  mocks.withTenantTransaction.mockImplementation(async (_context, operation) =>
    operation({ query: mocks.query }),
  );
});

function patch(body: unknown) {
  return PATCH(new Request('http://localhost/api/whatsapp/config/details', {
    method: 'PATCH',
    body: JSON.stringify(body),
  }));
}

describe('WhatsApp configuration details', () => {
  it('reads only safe fields in the authenticated tenant', async () => {
    mocks.query.mockResolvedValue({ rows: [{
      phone_number_id: '123', has_verify_token: true, mirror_inbound_media: true,
    }] });
    const response = await GET();
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('viewer');
    expect(mocks.withTenantTransaction).toHaveBeenCalledWith(context, expect.any(Function));
    const [sql, params] = mocks.query.mock.calls[0];
    expect(sql).not.toMatch(/SELECT \*/);
    expect(sql).not.toContain('access_token');
    expect(params).toEqual([context.accountId]);
    expect(await response.json()).toEqual({ config: {
      phone_number_id: '123', has_verify_token: true, mirror_inbound_media: true,
    } });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('allows admins to change the setting only for their account', async () => {
    mocks.query.mockResolvedValue({ rows: [{ id: 'config-1' }] });
    expect((await patch({ mirror_inbound_media: false })).status).toBe(200);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('admin');
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining('UPDATE app.whatsapp_config'), [
      context.accountId, false,
    ]);
  });

  it('rejects unauthorized and invalid updates without querying', async () => {
    mocks.requirePostgresRole.mockRejectedValueOnce(new Error('forbidden'));
    expect((await patch({ mirror_inbound_media: false })).status).toBe(403);
    expect((await patch({ mirror_inbound_media: 'false' })).status).toBe(400);
    expect((await patch({ mirror_inbound_media: false, account_id: 'other' })).status).toBe(400);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();
  });

  it('reports a missing configuration instead of claiming an update', async () => {
    mocks.query.mockResolvedValue({ rows: [] });
    expect((await patch({ mirror_inbound_media: true })).status).toBe(404);
  });
});
