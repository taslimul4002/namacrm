import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  app: vi.fn(), worker: vi.fn(), query: vi.fn(), reconcile: vi.fn(),
}));
vi.mock('@/lib/postgres/tenant-transaction', () => ({ withTenantTransaction: mocks.app }));
vi.mock('@/lib/postgres/worker-tenant-transaction', () => ({ withWorkerTenantTransaction: mocks.worker }));
vi.mock('@/lib/whatsapp/postgres-message-status', () => ({ reconcilePostgresPendingStatuses: mocks.reconcile }));
import { persistSentMessage } from './send-repository';

const ctx = { userId: '00000000-0000-0000-0000-000000000001', accountId: '10000000-0000-0000-0000-000000000001' };

beforeEach(() => {
  mocks.query.mockReset().mockResolvedValue({ rows: [{ id: 'message' }] });
  mocks.app.mockReset().mockImplementation(async (_ctx, operation) => operation({ query: mocks.query }));
  mocks.worker.mockReset().mockImplementation(async (_account, operation) => operation({ query: mocks.query }));
  mocks.reconcile.mockReset().mockResolvedValue([]);
});

it('atomically saves the sent message and preview, then reconciles early statuses', async () => {
  const result = await persistSentMessage(ctx, {
    conversationId: 'conversation', senderId: ctx.userId, contentType: 'text',
    contentText: 'Hello', mediaUrl: null, templateName: null,
    interactivePayload: null, whatsappMessageId: 'wamid', replyToMessageId: null,
    preview: 'Hello',
  });
  expect(result).toEqual({ id: 'message' });
  expect(mocks.app).toHaveBeenCalledWith(ctx, expect.any(Function));
  expect(mocks.query.mock.calls[0][1]).toEqual([
    ctx.accountId, 'conversation', ctx.userId, 'text', 'Hello', null, null, null, 'wamid', null,
  ]);
  expect(mocks.query.mock.calls[1][1]).toEqual([ctx.accountId, 'conversation', 'Hello']);
  expect(mocks.reconcile).toHaveBeenCalledWith(expect.anything(), ctx.accountId, 'wamid');
});

it('does not reconcile pending statuses if the message transaction fails', async () => {
  mocks.app.mockRejectedValueOnce(new Error('database unavailable'));
  await expect(persistSentMessage(ctx, {
    conversationId: 'conversation', senderId: ctx.userId, contentType: 'text',
    contentText: 'Hello', mediaUrl: null, templateName: null,
    interactivePayload: null, whatsappMessageId: 'wamid', replyToMessageId: null,
    preview: 'Hello',
  })).rejects.toThrow('database unavailable');
  expect(mocks.worker).not.toHaveBeenCalled();
});
