import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePostgresRole: vi.fn(),
  toErrorResponse: vi.fn(() => Response.json({ error: 'forbidden' }, { status: 403 })),
  withTenantTransaction: vi.fn(),
  query: vi.fn(),
  config: vi.fn(),
  send: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: mocks.requirePostgresRole,
  toErrorResponse: mocks.toErrorResponse,
}));
vi.mock('@/lib/postgres/tenant-transaction', () => ({
  withTenantTransaction: mocks.withTenantTransaction,
}));
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({ eq: (_column: string, id: string) => ({ maybeSingle: () => mocks.config(id) }) }),
    }),
  }),
}));
vi.mock('@/lib/whatsapp/meta-api', () => ({ sendReactionMessage: mocks.send }));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'token' }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  RATE_LIMITS: { react: {} },
}));
import { POST } from './route';

const accountId = '10000000-0000-0000-0000-000000000001';
const userId = '00000000-0000-0000-0000-000000000001';
const messageId = '20000000-0000-0000-0000-000000000001';
const conversationId = '30000000-0000-0000-0000-000000000001';

function request(emoji = '👍') {
  return new Request('http://localhost/api/whatsapp/react', {
    method: 'POST',
    body: JSON.stringify({ message_id: messageId, emoji }),
  });
}

beforeEach(() => {
  mocks.requirePostgresRole.mockReset().mockResolvedValue({ accountId, userId });
  mocks.withTenantTransaction.mockReset().mockImplementation(
    async (_ctx, operation) => operation({ query: mocks.query }),
  );
  mocks.query.mockReset().mockResolvedValue({ rows: [{
    id: messageId, message_id: 'wamid-1', conversation_id: conversationId,
    phone: '+14155550123', wa_user_id: null,
  }] });
  mocks.config.mockReset().mockResolvedValue({
    data: { phone_number_id: 'phone-id', access_token: 'encrypted' }, error: null,
  });
  mocks.send.mockReset().mockResolvedValue({});
});

describe('PostgreSQL business reaction', () => {
  it('sends and replaces the account-scoped business reaction', async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('agent');
    expect(mocks.query.mock.calls[0][1]).toEqual([messageId, accountId]);
    expect(mocks.config).toHaveBeenCalledWith(accountId);
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ targetMessageId: 'wamid-1', emoji: '👍' }));
    expect(mocks.query.mock.calls[2][0]).toContain("ON CONFLICT (message_id) WHERE actor_type = 'agent'");
    expect(mocks.query.mock.calls[2][1]).toEqual([accountId, conversationId, messageId, userId, '👍']);
  });

  it('removes a reaction after sending the removal to Meta', async () => {
    expect((await POST(request(''))).status).toBe(200);
    expect(mocks.query.mock.calls[2][0]).toContain('DELETE FROM app.message_reactions');
    expect(mocks.query.mock.calls[2][1]).toEqual([accountId, messageId]);
  });

  it('does not contact Meta for a missing or cross-account message', async () => {
    mocks.query.mockResolvedValueOnce({ rows: [] });
    expect((await POST(request())).status).toBe(404);
    expect(mocks.config).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('does not persist a reaction when Meta rejects it', async () => {
    mocks.send.mockRejectedValueOnce(new Error('Meta unavailable'));
    expect((await POST(request())).status).toBe(502);
    expect(mocks.query).toHaveBeenCalledTimes(2);
  });

  it('does not touch data or Meta for a forbidden viewer', async () => {
    mocks.requirePostgresRole.mockRejectedValueOnce(new Error('forbidden'));
    expect((await POST(request())).status).toBe(403);
    expect(mocks.withTenantTransaction).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
