import { withTenantTransaction, type TenantIdentity } from '@/lib/postgres/tenant-transaction';
import { withWorkerTenantTransaction } from '@/lib/postgres/worker-tenant-transaction';
import { reconcilePostgresPendingStatuses } from '@/lib/whatsapp/postgres-message-status';
import type { InteractiveMessagePayload } from '@/types';

export async function getSendConversation(ctx: TenantIdentity, id: string) {
  return withTenantTransaction(ctx, async (client) => {
    const result = await client.query(
      `SELECT c.*, to_jsonb(contact) AS contact FROM app.conversations c
       JOIN app.contacts contact ON (contact.id, contact.account_id) = (c.contact_id, c.account_id)
       WHERE c.account_id = $1 AND c.id = $2`,
      [ctx.accountId, id],
    );
    return result.rows[0] ?? null;
  });
}

export async function getSendReply(ctx: TenantIdentity, conversationId: string, id: string) {
  return withTenantTransaction(ctx, async (client) => {
    const result = await client.query<{ message_id: string | null }>(
      `SELECT message_id FROM app.messages
       WHERE account_id = $1 AND conversation_id = $2 AND id = $3`,
      [ctx.accountId, conversationId, id],
    );
    return result.rows[0] ?? null;
  });
}

export async function updateSendContactPhone(ctx: TenantIdentity, contactId: string, phone: string) {
  await withTenantTransaction(ctx, (client) => client.query(
    'UPDATE app.contacts SET phone = $3 WHERE account_id = $1 AND id = $2',
    [ctx.accountId, contactId, phone],
  ));
}

export async function persistSentMessage(ctx: TenantIdentity, input: {
  conversationId: string;
  senderId: string | null;
  contentType: string;
  contentText: string | null;
  mediaUrl: string | null;
  templateName: string | null;
  interactivePayload: InteractiveMessagePayload | null;
  whatsappMessageId: string;
  replyToMessageId: string | null;
  preview: string;
}) {
  const message = await withTenantTransaction(ctx, async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO app.messages
        (account_id, conversation_id, sender_type, sender_id, content_type, content_text,
         media_url, template_name, interactive_payload, message_id, status, reply_to_message_id)
       VALUES ($1, $2, 'agent', $3, $4, $5, $6, $7, $8::jsonb, $9, 'sent', $10)
       RETURNING id`,
      [ctx.accountId, input.conversationId, input.senderId, input.contentType, input.contentText,
        input.mediaUrl, input.templateName,
        input.interactivePayload === null ? null : JSON.stringify(input.interactivePayload), input.whatsappMessageId,
        input.replyToMessageId],
    );
    await client.query(
      `UPDATE app.conversations SET last_message_text = $3, last_message_at = now()
       WHERE account_id = $1 AND id = $2`,
      [ctx.accountId, input.conversationId, input.preview],
    );
    return inserted.rows[0];
  });
  try {
    await withWorkerTenantTransaction(ctx.accountId, (client) =>
      reconcilePostgresPendingStatuses(client, ctx.accountId, input.whatsappMessageId),
    );
  } catch (error) {
    console.error('[send] PostgreSQL pending status reconciliation failed:', error);
  }
  return message;
}
