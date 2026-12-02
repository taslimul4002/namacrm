import { NextResponse } from 'next/server';

import { isUuid } from '@/lib/api/v1/pagination';
import { requirePostgresRole, toErrorResponse } from '@/lib/auth/account';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit';
import {
  sendMessageToConversation,
  SendMessageError,
  validateSendMessageParams,
} from '@/lib/whatsapp/send-message';

export async function POST(request: Request) {
  try {
    const ctx = await requirePostgresRole('agent');
    const limit = checkRateLimit(`send:${ctx.userId}`, RATE_LIMITS.send);
    if (!limit.success) return rateLimitResponse(limit);
    const body = await request.json().catch(() => null);
    if (
      typeof body?.conversation_id !== 'string' ||
      !isUuid(body.conversation_id) ||
      typeof body.message_type !== 'string' ||
      ['content_text', 'media_url', 'filename', 'template_name', 'template_language'].some(
        (key) => body[key] != null && typeof body[key] !== 'string',
      ) ||
      (body.template_params != null &&
        (!Array.isArray(body.template_params) ||
          !body.template_params.every((param: unknown) => typeof param === 'string'))) ||
      (body.template_message_params != null &&
        (typeof body.template_message_params !== 'object' ||
          Array.isArray(body.template_message_params))) ||
      (body.reply_to_message_id != null &&
        (typeof body.reply_to_message_id !== 'string' || !isUuid(body.reply_to_message_id)))
    ) {
      return NextResponse.json({ error: 'Invalid message' }, { status: 400 });
    }

    validateSendMessageParams({
      messageType: body.message_type,
      contentText: body.content_text,
      mediaUrl: body.media_url,
      templateName: body.template_name,
      interactivePayload: body.interactive_payload,
    });

    const result = await sendMessageToConversation(supabaseAdmin(), ctx.accountId, {
      conversationId: body.conversation_id,
      messageType: body.message_type,
      contentText: body.content_text,
      mediaUrl: body.media_url,
      filename: body.filename,
      templateName: body.template_name,
      templateLanguage: body.template_language,
      templateParams: body.template_params,
      templateMessageParams: body.template_message_params,
      interactivePayload: body.interactive_payload,
      replyToMessageId: body.reply_to_message_id,
      senderId: ctx.userId,
    }, ctx);
    return NextResponse.json({
      success: true,
      message_id: result.messageId,
      whatsapp_message_id: result.whatsappMessageId,
    });
  } catch (error) {
    if (error instanceof SendMessageError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return toErrorResponse(error);
  }
}
