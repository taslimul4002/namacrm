import type { Conversation, ConversationStatus, Message, MessageReaction } from '@/types';

export class InboxRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...init });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new InboxRequestError(body?.error || `HTTP ${response.status}`, response.status);
  if (!body) throw new Error('Invalid inbox response');
  return body as T;
}

const conversationsUrl = '/api/crm/inbox/conversations';

export async function fetchInboxConversations(): Promise<Conversation[]> {
  const data = await request<{ conversations: Conversation[] }>(conversationsUrl);
  return data.conversations;
}

export async function fetchInboxMessages(
  conversationId: string,
  before?: Pick<Message, 'id' | 'created_at'>,
): Promise<{ messages: Message[]; hasOlder: boolean }> {
  const query = before
    ? `?${new URLSearchParams({ beforeId: before.id, beforeTime: before.created_at })}`
    : '';
  return request(`${conversationsUrl}/${encodeURIComponent(conversationId)}/messages${query}`);
}

export async function fetchInboxReactions(conversationId: string): Promise<MessageReaction[]> {
  const data = await request<{ reactions: MessageReaction[] }>(
    `${conversationsUrl}/${encodeURIComponent(conversationId)}/reactions`,
  );
  return data.reactions;
}

export type ConversationUpdate =
  | { status: ConversationStatus }
  | { assigned_agent_id: string | null }
  | { unread_count: 0 };

export async function updateInboxConversation(conversationId: string, update: ConversationUpdate) {
  return request<{ conversation: Conversation }>(
    `${conversationsUrl}/${encodeURIComponent(conversationId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(update),
    },
  );
}
