import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePostgresRole: vi.fn(),
  toErrorResponse: vi.fn(() => Response.json({ error: 'Internal error' }, { status: 500 })),
  getWhatsAppConfig: vi.fn(),
  decrypt: vi.fn(),
  verifyPhoneNumber: vi.fn(),
  getSubscribedApps: vi.fn(),
}));

vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: mocks.requirePostgresRole,
  toErrorResponse: mocks.toErrorResponse,
}));
vi.mock('@/lib/whatsapp/postgres-config', () => ({ getWhatsAppConfig: mocks.getWhatsAppConfig }));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: mocks.decrypt }));
vi.mock('@/lib/whatsapp/meta-api', () => ({
  verifyPhoneNumber: mocks.verifyPhoneNumber,
  getSubscribedApps: mocks.getSubscribedApps,
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => Response.json({}, { status: 429 }),
  RATE_LIMITS: { whatsappAdmin: {} },
}));

import { GET } from './route';

const context = { userId: 'user-1', accountId: 'account-1', role: 'viewer' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requirePostgresRole.mockResolvedValue(context);
  mocks.decrypt.mockReturnValue('decrypted');
  mocks.verifyPhoneNumber.mockResolvedValue({});
  mocks.getSubscribedApps.mockResolvedValue([{ id: 'app' }]);
});

it('uses PostgreSQL account context for registration diagnostics', async () => {
  mocks.getWhatsAppConfig.mockResolvedValue({
    access_token: 'encrypted', phone_number_id: '123', waba_id: '456',
    registered_at: '2026-01-01', subscribed_apps_at: null, last_registration_error: null,
  });
  const response = await GET();
  expect(mocks.requirePostgresRole).toHaveBeenCalledWith('viewer');
  expect(mocks.getWhatsAppConfig).toHaveBeenCalledWith(context);
  expect(await response.json()).toMatchObject({ live: true });
});

it('does not turn database errors into a missing config', async () => {
  mocks.getWhatsAppConfig.mockRejectedValue(new Error('database unavailable'));
  expect((await GET()).status).toBe(500);
  expect(mocks.toErrorResponse).toHaveBeenCalled();
  expect(mocks.verifyPhoneNumber).not.toHaveBeenCalled();
});
