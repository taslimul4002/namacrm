import { NextResponse } from 'next/server';

import { isUuid } from '@/lib/api/v1/pagination';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { withTenantTransaction } from '@/lib/postgres/tenant-transaction';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import { decrypt } from '@/lib/whatsapp/encryption';
import { sendReactionMessage } from '@/lib/whatsapp/meta-api';
import { resolveContactSendTarget } from '@/lib/whatsapp/wa-identity';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

export async function POST(request: Request) {
  try {
    const ctx = await requirePostgresRole('agent');
    const limit = checkRateLimit(`react:${ctx.userId}`, RATE_LIMITS.react);
    if (!limit.success) return rateLimitResponse(limit);

    const body = await request.json().catch(() => null);
    if (
      typeof body?.message_id !== 'string' ||
      !isUuid(body.message_id) ||
      typeof body.emoji !== 'string' ||
      body.emoji.length > 64
    ) {
      return NextResponse.json({ error: t('react.idEmojiRequired') }, { status: 400 });
    }

    const result = await withTenantTransaction(ctx, async (client) => {
      const target = await client.query<{
        id: string;
        message_id: string | null;
        conversation_id: string;
        phone: string;
        wa_user_id: string | null;
      }>(
        `SELECT m.id, m.message_id, m.conversation_id, c.phone, c.wa_user_id
         FROM app.messages m
         JOIN app.conversations v ON (v.id, v.account_id) = (m.conversation_id, m.account_id)
         JOIN app.contacts c ON (c.id, c.account_id) = (v.contact_id, v.account_id)
         WHERE m.id = $1 AND m.account_id = $2`,
        [body.message_id, ctx.accountId],
      );
      const message = target.rows[0];
      if (!message) return { status: 404, error: t('react.messageNotFound') };
      if (!message.message_id) return { status: 400, error: t('react.notSent') };
      const recipient = resolveContactSendTarget(message);
      if (!recipient) return { status: 400, error: t('react.contactNoPhone') };

      // WhatsApp settings have not yet moved to PostgreSQL. Only the
      // authenticated account's credentials are read from the legacy store.
      const { data: config, error } = await supabaseAdmin()
        .from('whatsapp_config')
        .select('phone_number_id, access_token')
        .eq('account_id', ctx.accountId)
        .maybeSingle();
      if (error || !config) {
        return { status: 400, error: t('common.whatsappNotConfiguredDot') };
      }

      // Serialize the Meta action and PostgreSQL replacement for this
      // message so concurrent agents cannot reverse their visible reaction.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
        `inbox-reaction:${ctx.accountId}:${message.id}`,
      ]);
      try {
        await sendReactionMessage({
          phoneNumberId: config.phone_number_id,
          accessToken: decrypt(config.access_token),
          to: recipient.target,
          targetMessageId: message.message_id,
          emoji: body.emoji,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : t('react.unknownMetaError');
        return { status: 502, error: t('react.metaError', { message }) };
      }

      if (body.emoji === '') {
        await client.query(
          `DELETE FROM app.message_reactions
           WHERE account_id = $1 AND message_id = $2 AND actor_type = 'agent'`,
          [ctx.accountId, message.id],
        );
      } else {
        await client.query(
          `INSERT INTO app.message_reactions
            (account_id, conversation_id, message_id, actor_type, actor_id, emoji)
           VALUES ($1, $2, $3, 'agent', $4, $5)
           ON CONFLICT (message_id) WHERE actor_type = 'agent'
           DO UPDATE SET actor_id = EXCLUDED.actor_id, emoji = EXCLUDED.emoji`,
          [ctx.accountId, message.conversation_id, message.id, ctx.userId, body.emoji],
        );
      }
      return { status: 200 };
    });

    return result.error
      ? NextResponse.json({ error: result.error }, { status: result.status })
      : NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error in WhatsApp react POST:', error);
    return toErrorResponse(error);
  }
}
