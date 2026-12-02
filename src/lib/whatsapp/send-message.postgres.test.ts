import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  conversation: vi.fn(),
  reply: vi.fn(),
  persist: vi.fn(),
  updatePhone: vi.fn(),
  sendText: vi.fn(),
  from: vi.fn(),
}));
vi.mock('@/lib/inbox/send-repository', () => ({
  getSendConversation: mocks.conversation,
  getSendReply: mocks.reply,
  persistSentMessage: mocks.persist,
  updateSendContactPhone: mocks.updatePhone,
}));
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTextMessage: mocks.sendText,
  sendTemplateMessage: vi.fn(),
  sendMediaMessage: vi.fn(),
  sendInteractiveButtons: vi.fn(),
  sendInteractiveList: vi.fn(),
}));
vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: () => 'token', encrypt: () => 'encrypted', isLegacyFormat: () => false,
}));
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const builder = {
        update: () => builder,
        eq: () => builder,
        then: (resolve: (value: unknown) => void) => resolve({ error: null }),
      };
      return builder;
    },
  }),
}));
vi.mock('@/lib/storage/media-store', () => ({ createMetaMediaUrl: vi.fn() }));
import { sendMessageToConversation } from './send-message';

const ctx = { userId: '00000000-0000-0000-0000-000000000001', accountId: '10000000-0000-0000-0000-000000000001' };
const conversationId = '20000000-0000-0000-0000-000000000001';
const replyId = '30000000-0000-0000-0000-000000000001';
const db = { from: mocks.from } as never;

beforeEach(() => {
  mocks.conversation.mockReset().mockResolvedValue({
    id: conversationId, contact: { id: 'contact', phone: '+14155550123' },
  });
  mocks.reply.mockReset().mockResolvedValue({ message_id: 'wamid-parent' });
  mocks.persist.mockReset().mockResolvedValue({ id: 'message' });
  mocks.updatePhone.mockReset();
  mocks.sendText.mockReset().mockResolvedValue({ messageId: 'wamid-new' });
  mocks.from.mockReset().mockImplementation((table: string) => {
    if (table !== 'whatsapp_config') throw new Error(`unexpected legacy inbox access: ${table}`);
    return {
      select: () => ({
        eq: () => ({ single: async () => ({ data: { phone_number_id: 'phone', access_token: 'encrypted' }, error: null }) }),
      }),
    };
  });
});

describe('PostgreSQL send core', () => {
  it('resolves and persists the message through the authenticated repository', async () => {
    const result = await sendMessageToConversation(db, ctx.accountId, {
      conversationId, messageType: 'text', contentText: 'Hello',
      replyToMessageId: replyId, senderId: ctx.userId,
    }, ctx);
    expect(result).toEqual({ messageId: 'message', whatsappMessageId: 'wamid-new' });
    expect(mocks.reply).toHaveBeenCalledWith(ctx, conversationId, replyId);
    expect(mocks.sendText).toHaveBeenCalledWith(expect.objectContaining({ text: 'Hello', contextMessageId: 'wamid-parent' }));
    expect(mocks.persist).toHaveBeenCalledWith(ctx, expect.objectContaining({
      conversationId, senderId: ctx.userId, contentText: 'Hello',
      whatsappMessageId: 'wamid-new', replyToMessageId: replyId,
    }));
    expect(mocks.from).toHaveBeenCalledTimes(1);
  });

  it('rejects a reply not in the conversation before calling Meta', async () => {
    mocks.reply.mockResolvedValueOnce(null);
    await expect(sendMessageToConversation(db, ctx.accountId, {
      conversationId, messageType: 'text', contentText: 'Hello', replyToMessageId: replyId,
    }, ctx)).rejects.toMatchObject({ status: 400 });
    expect(mocks.sendText).not.toHaveBeenCalled();
  });

  it('surfaces persistence failures after Meta accepts the message', async () => {
    mocks.persist.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(sendMessageToConversation(db, ctx.accountId, {
      conversationId, messageType: 'text', contentText: 'Hello',
    }, ctx)).rejects.toMatchObject({ status: 500, code: 'db_error' });
    expect(mocks.sendText).toHaveBeenCalledTimes(1);
  });
});
