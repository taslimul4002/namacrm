import type { PoolClient } from 'pg';

import { withWorkerTenantTransaction } from '@/lib/postgres/worker-tenant-transaction';
import {
  canAdvanceMessageStatus,
  furthestReachableStatus,
  isMessageStatus,
  statusesAdvanceableTo,
} from './message-status';
import type {
  AdvancedMessage,
  IncomingMessageStatus,
  MessageStatusFailure,
} from './message-status-sync';

type MessageRow = AdvancedMessage & { status: string };
type PendingRow = {
  status: string;
  error_code: number | null;
  error_title: string | null;
  error_details: string | null;
};

async function lockMessageId(client: PoolClient, accountId: string, wamid: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
    `inbox-status:${accountId}:${wamid}`,
  ]);
}

async function advance(
  client: PoolClient,
  accountId: string,
  rows: MessageRow[],
  status: string,
  failure: MessageStatusFailure | null,
): Promise<AdvancedMessage[]> {
  const ids = rows.filter((row) => canAdvanceMessageStatus(row.status, status)).map((row) => row.id);
  if (!ids.length) return [];
  const result = await client.query<AdvancedMessage>(
    `UPDATE app.messages SET status = $3,
      error_code = CASE WHEN $3 = 'failed' AND $5::integer IS NOT NULL THEN $5 ELSE error_code END,
      error_title = CASE WHEN $3 = 'failed' AND $5::integer IS NOT NULL THEN $6 ELSE error_title END,
      error_details = CASE WHEN $3 = 'failed' AND $5::integer IS NOT NULL THEN $7 ELSE error_details END
     WHERE account_id = $1 AND id = ANY($2::uuid[]) AND status = ANY($4::text[])
     RETURNING id, conversation_id`,
    [accountId, ids, status, statusesAdvanceableTo(status), failure?.code ?? null, failure?.title ?? null, failure?.details ?? null],
  );
  return result.rows;
}

async function findMessages(client: PoolClient, accountId: string, wamid: string) {
  return (await client.query<MessageRow>(
    `SELECT id, conversation_id, status FROM app.messages
     WHERE account_id = $1 AND message_id = $2 FOR UPDATE`,
    [accountId, wamid],
  )).rows;
}

export async function applyPostgresMessageStatus(
  accountId: string,
  incoming: IncomingMessageStatus,
): Promise<AdvancedMessage[]> {
  if (!incoming.wamid || !isMessageStatus(incoming.status)) return [];
  return withWorkerTenantTransaction(accountId, async (client) => {
    await lockMessageId(client, accountId, incoming.wamid);
    const messages = await findMessages(client, accountId, incoming.wamid);
    if (messages.length) {
      return advance(client, accountId, messages, incoming.status, incoming.failure);
    }
    await client.query(
      `INSERT INTO app.pending_message_statuses
        (account_id, wamid, status, error_code, error_title, error_details, status_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (account_id, wamid, status) DO NOTHING`,
      [accountId, incoming.wamid, incoming.status, incoming.failure?.code ?? null,
        incoming.failure?.title ?? null, incoming.failure?.details ?? null, incoming.statusAt],
    );
    await client.query(
      `DELETE FROM app.pending_message_statuses
       WHERE account_id = $1 AND created_at < now() - interval '24 hours'`,
      [accountId],
    );
    return [];
  });
}

/**
 * Insert the outbound row and reconcile pending statuses under the same
 * advisory lock as the webhook. Call this inside the worker transaction.
 */
export async function reconcilePostgresPendingStatuses(
  client: PoolClient,
  accountId: string,
  wamid: string,
): Promise<AdvancedMessage[]> {
  await lockMessageId(client, accountId, wamid);
  const pending = (await client.query<PendingRow>(
    `SELECT status, error_code, error_title, error_details
     FROM app.pending_message_statuses WHERE account_id = $1 AND wamid = $2`,
    [accountId, wamid],
  )).rows;
  if (!pending.length) return [];
  const messages = await findMessages(client, accountId, wamid);
  if (!messages.length) return [];
  const advanced: AdvancedMessage[] = [];
  for (const message of messages) {
    const next = furthestReachableStatus(message.status, pending.map((row) => row.status));
    if (!next) continue;
    const failed = pending.find((row) => row.status === 'failed');
    const failure = next === 'failed' && failed?.error_code != null
      ? { code: failed.error_code, title: failed.error_title ?? '', details: failed.error_details }
      : null;
    advanced.push(...await advance(client, accountId, [message], next, failure));
  }
  await client.query('DELETE FROM app.pending_message_statuses WHERE account_id = $1 AND wamid = $2', [accountId, wamid]);
  return advanced;
}
