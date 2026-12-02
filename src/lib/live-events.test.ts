import { describe, expect, it } from 'vitest';

import { filterDatabaseLiveEvent, isLiveChange } from './live-events';

const accountId = '10000000-0000-0000-0000-000000000001';
const otherAccountId = '10000000-0000-0000-0000-000000000002';
const userId = '00000000-0000-0000-0000-000000000001';
const otherUserId = '00000000-0000-0000-0000-000000000002';

function payload(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    table: 'messages',
    operation: 'INSERT',
    id: '20000000-0000-0000-0000-000000000001',
    account_id: accountId,
    conversation_id: '30000000-0000-0000-0000-000000000001',
    user_id: null,
    ...overrides,
  });
}

describe('live event filtering', () => {
  it('keeps only invalidation fields for the authenticated account', () => {
    expect(filterDatabaseLiveEvent(payload(), accountId, userId)).toEqual({
      table: 'messages',
      operation: 'INSERT',
      id: '20000000-0000-0000-0000-000000000001',
      conversationId: '30000000-0000-0000-0000-000000000001',
    });
  });

  it('drops notifications addressed to a different account member', () => {
    expect(
      filterDatabaseLiveEvent(
        payload({
          table: 'notifications',
          user_id: otherUserId,
        }),
        accountId,
        userId,
      ),
    ).toBeNull();
  });

  it('drops other-account events and malformed or unsupported payloads', () => {
    expect(
      filterDatabaseLiveEvent(
        payload({ account_id: otherAccountId }),
        accountId,
        userId,
      ),
    ).toBeNull();
    expect(filterDatabaseLiveEvent('{', accountId, userId)).toBeNull();
    expect(
      filterDatabaseLiveEvent(payload({ table: 'users' }), accountId, userId),
    ).toBeNull();
  });

  it('validates client event shapes before dispatch', () => {
    expect(
      isLiveChange({
        table: 'member_presence',
        operation: 'DELETE',
        id: null,
        conversationId: null,
      }),
    ).toBe(true);
    expect(isLiveChange({ table: 'users', operation: 'UPDATE' })).toBe(false);
  });
});
