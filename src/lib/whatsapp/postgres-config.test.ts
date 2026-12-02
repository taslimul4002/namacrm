import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock('@/lib/postgres/tenant-transaction', () => ({
  withTenantTransaction: mocks.transaction,
}));

const { getWhatsAppConfig, isWhatsAppPhoneNumberClaimedElsewhere, saveWhatsAppConfig } =
  await import('./postgres-config');

const context = {
  userId: '00000000-0000-0000-0000-000000000001',
  accountId: '10000000-0000-0000-0000-000000000001',
  role: 'admin' as const,
  user: {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'admin@example.test',
    name: 'Admin',
    image: null,
    created_at: '2026-01-01T00:00:00.000Z',
  },
  account: {
    id: '10000000-0000-0000-0000-000000000001',
    name: 'Acme',
    default_currency: 'USD',
  },
};

beforeEach(() => {
  mocks.query.mockReset().mockResolvedValue({ rows: [] });
  mocks.transaction.mockReset().mockImplementation(
    async (_identity, operation: (client: { query: typeof mocks.query }) => Promise<unknown>) =>
      operation({ query: mocks.query }),
  );
});

describe('PostgreSQL WhatsApp config repository', () => {
  it('reads the config using the authenticated account context', async () => {
    const config = { id: 'config-id', account_id: context.accountId };
    mocks.query.mockResolvedValueOnce({ rows: [config] });

    await expect(getWhatsAppConfig(context)).resolves.toEqual(config);

    expect(mocks.transaction).toHaveBeenCalledWith(
      context,
      expect.any(Function),
    );
    expect(mocks.query).toHaveBeenCalledWith(
      'SELECT * FROM app.whatsapp_config WHERE account_id = $1',
      [context.accountId],
    );
  });

  it('uses the restricted claim function and passes only the requested phone id', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [{ claimed: true }] });

    await expect(
      isWhatsAppPhoneNumberClaimedElsewhere(context, 'phone-id'),
    ).resolves.toBe(true);

    expect(mocks.query).toHaveBeenCalledWith(
      'SELECT app.whatsapp_phone_number_claimed_elsewhere($1) AS claimed',
      ['phone-id'],
    );
  });

  it('derives account and audit user from the authenticated context on save', async () => {
    const config = {
      phone_number_id: 'phone-id',
      waba_id: null,
      access_token: 'encrypted-token',
      verify_token: null,
      status: 'connected' as const,
      connected_at: null,
      registered_at: null,
      subscribed_apps_at: null,
      last_registration_error: null,
    };

    await saveWhatsAppConfig(context, config);

    expect(mocks.query).toHaveBeenCalledWith(
      expect.stringContaining('ON CONFLICT (account_id) DO UPDATE'),
      [
        context.accountId,
        context.userId,
        'phone-id',
        null,
        'encrypted-token',
        null,
        'connected',
        null,
        null,
        null,
        null,
      ],
    );
  });
});
