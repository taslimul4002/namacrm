import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requirePostgresRole: vi.fn(),
  toErrorResponse: vi.fn((error: unknown) =>
    Response.json({ error: String(error) }, { status: 500 }),
  ),
  subscribe: vi.fn(),
  notificationHandler: vi.fn<(payload: string | null) => void>(),
}));

vi.mock('@/lib/auth/account', () => ({
  requirePostgresRole: mocks.requirePostgresRole,
  toErrorResponse: mocks.toErrorResponse,
}));
vi.mock('@/lib/postgres/live-events', () => ({
  subscribeToLiveEvents: mocks.subscribe,
}));

import { GET } from './route';

const context = {
  userId: '00000000-0000-0000-0000-000000000001',
  accountId: '10000000-0000-0000-0000-000000000001',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requirePostgresRole.mockResolvedValue(context);
  mocks.subscribe.mockImplementation(async (handler: (payload: string | null) => void) => {
    mocks.notificationHandler.mockImplementation(handler);
    return vi.fn();
  });
});

describe('live events endpoint', () => {
  it('authenticates, emits only scoped invalidations, and releases on disconnect', async () => {
    const abort = new AbortController();
    const response = await GET(
      new Request('http://localhost/api/live/events', { signal: abort.signal }),
    );
    const reader = response.body!.getReader();

    expect(response.headers.get('Content-Type')).toContain('text/event-stream');
    expect(response.headers.get('Cache-Control')).toContain('no-cache');
    expect(response.headers.get('X-Accel-Buffering')).toBe('no');
    expect(mocks.requirePostgresRole).toHaveBeenCalledWith(
      'viewer',
      expect.any(Headers),
    );
    expect(mocks.subscribe).toHaveBeenCalledOnce();

    mocks.notificationHandler(
      JSON.stringify({
        table: 'notifications',
        operation: 'INSERT',
        id: 'notification-id',
        account_id: context.accountId,
        user_id: '00000000-0000-0000-0000-000000000002',
      }),
    );
    mocks.notificationHandler(
      JSON.stringify({
        table: 'messages',
        operation: 'INSERT',
        id: 'message-id',
        account_id: context.accountId,
        conversation_id: 'conversation-id',
      }),
    );

    const event = new TextDecoder().decode((await reader.read()).value);
    expect(event).toContain('event: change');
    expect(event).toContain('"id":"message-id"');
    expect(event).not.toContain(context.accountId);
    expect(event).not.toContain('user_id');

    abort.abort();
    await expect(reader.read()).resolves.toMatchObject({ done: true });
  });
});
