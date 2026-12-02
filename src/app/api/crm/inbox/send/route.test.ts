import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePostgresRole: vi.fn(),
  toErrorResponse: vi.fn(() => Response.json({ error: 'forbidden' }, { status: 403 })),
  send: vi.fn(),
  validate: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: mocks.requirePostgresRole,
  toErrorResponse: mocks.toErrorResponse,
}));
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ legacy: true }) }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  rateLimitResponse: () => new Response(null, { status: 429 }),
  RATE_LIMITS: { send: {} },
}));
vi.mock('@/lib/whatsapp/send-message', () => ({
  sendMessageToConversation: mocks.send,
  validateSendMessageParams: mocks.validate,
  SendMessageError: class SendMessageError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  },
}));
import { POST } from './route';

const ctx = { userId: '00000000-0000-0000-0000-000000000001', accountId: '10000000-0000-0000-0000-000000000001' };
const conversationId = '20000000-0000-0000-0000-000000000001';

function request(body: unknown) {
  return new Request('http://localhost/api/crm/inbox/send', {
    method: 'POST', body: JSON.stringify(body),
  });
}
beforeEach(() => {
  mocks.requirePostgresRole.mockReset().mockResolvedValue(ctx);
  mocks.validate.mockReset();
  mocks.send.mockReset().mockResolvedValue({ messageId: 'internal-id', whatsappMessageId: 'wamid' });
});

describe('PostgreSQL inbox send', () => {
  it('uses the authenticated tenant and sender, not client-supplied identity', async () => {
    const response = await POST(request({
      conversation_id: conversationId, message_type: 'text', content_text: 'Hello',
      account_id: 'attacker', sender_id: 'attacker',
    }));
    expect(response.status).toBe(200);
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith('agent');
    expect(mocks.send).toHaveBeenCalledWith(
      { legacy: true }, ctx.accountId,
      expect.objectContaining({ conversationId, senderId: ctx.userId, contentText: 'Hello' }),
      ctx,
    );
    await expect(response.json()).resolves.toMatchObject({ message_id: 'internal-id' });
  });

  it('rejects invalid IDs and malformed values before sending', async () => {
    expect((await POST(request({ conversation_id: 'bad', message_type: 'text' }))).status).toBe(400);
    expect((await POST(request({ conversation_id: conversationId, message_type: 'text', content_text: {} }))).status).toBe(400);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('does not send for viewers', async () => {
    mocks.requirePostgresRole.mockRejectedValueOnce(new Error('forbidden'));
    expect((await POST(request({ conversation_id: conversationId, message_type: 'text' }))).status).toBe(403);
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
