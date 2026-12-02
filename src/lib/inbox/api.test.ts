import { afterEach, expect, it, vi } from 'vitest';

import { fetchInboxMessages, updateInboxConversation } from './api';

afterEach(() => vi.unstubAllGlobals());

it('passes both cursor components and disables caching', async () => {
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ messages: [], hasOlder: false }));
  vi.stubGlobal('fetch', fetchMock);
  await fetchInboxMessages('conversation', {
    id: 'message',
    created_at: '2026-01-01T12:00:00.123456Z',
  });
  const [url, options] = fetchMock.mock.calls[0];
  const query = new URL(url, 'http://localhost').searchParams;
  expect(query.get('beforeId')).toBe('message');
  expect(query.get('beforeTime')).toBe('2026-01-01T12:00:00.123456Z');
  expect(options.cache).toBe('no-store');
});

it('sends assignment through the conversation API and propagates errors', async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    Response.json({ error: 'Assignee is not an account member' }, { status: 409 }),
  );
  vi.stubGlobal('fetch', fetchMock);
  await expect(updateInboxConversation('conversation', { assigned_agent_id: 'agent' }))
    .rejects.toThrow('Assignee is not an account member');
  expect(fetchMock.mock.calls[0][1]).toMatchObject({
    method: 'PATCH',
    body: '{"assigned_agent_id":"agent"}',
  });
});
