export const LIVE_EVENT_TABLES = [
  'messages',
  'conversations',
  'message_reactions',
  'notifications',
  'member_presence',
] as const;

export type LiveEventTable = (typeof LIVE_EVENT_TABLES)[number];
export type LiveEventOperation = 'INSERT' | 'UPDATE' | 'DELETE';

export interface LiveChange {
  table: LiveEventTable;
  operation: LiveEventOperation;
  id: string | null;
  conversationId: string | null;
}

interface DatabaseLiveEvent {
  table: unknown;
  operation: unknown;
  id: unknown;
  account_id: unknown;
  conversation_id: unknown;
  user_id: unknown;
}

export function filterDatabaseLiveEvent(
  payload: string,
  accountId: string,
  userId: string,
): LiveChange | null {
  let event: DatabaseLiveEvent;
  try {
    event = JSON.parse(payload) as DatabaseLiveEvent;
  } catch {
    return null;
  }

  if (
    typeof event.table !== 'string' ||
    !LIVE_EVENT_TABLES.includes(event.table as LiveEventTable) ||
    (event.operation !== 'INSERT' &&
      event.operation !== 'UPDATE' &&
      event.operation !== 'DELETE') ||
    event.account_id !== accountId
  ) {
    return null;
  }

  if (event.table === 'notifications' && event.user_id !== userId) {
    return null;
  }

  return {
    table: event.table as LiveEventTable,
    operation: event.operation,
    id: typeof event.id === 'string' ? event.id : null,
    conversationId:
      typeof event.conversation_id === 'string'
        ? event.conversation_id
        : null,
  };
}

export function isLiveChange(value: unknown): value is LiveChange {
  if (!value || typeof value !== 'object') return false;
  const change = value as Partial<LiveChange>;
  return (
    typeof change.table === 'string' &&
    LIVE_EVENT_TABLES.includes(change.table as LiveEventTable) &&
    (change.operation === 'INSERT' ||
      change.operation === 'UPDATE' ||
      change.operation === 'DELETE') &&
    (change.id === null || typeof change.id === 'string') &&
    (change.conversationId === null ||
      typeof change.conversationId === 'string')
  );
}
