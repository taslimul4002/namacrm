import type { PostgresAccountContext } from '@/lib/auth/account';
import {
  withTenantTransaction,
  type TenantIdentity,
} from '@/lib/postgres/tenant-transaction';

export interface WhatsAppConfigRow {
  id: string;
  account_id: string;
  user_id: string;
  phone_number_id: string;
  waba_id: string | null;
  access_token: string;
  verify_token: string | null;
  status: 'connected' | 'disconnected';
  connected_at: string | null;
  registered_at: string | null;
  subscribed_apps_at: string | null;
  last_registration_error: string | null;
  mirror_inbound_media: boolean;
  created_at: string;
  updated_at: string;
}

export type WhatsAppConfigUpdate = Pick<
  WhatsAppConfigRow,
  | 'phone_number_id'
  | 'waba_id'
  | 'access_token'
  | 'verify_token'
  | 'status'
  | 'connected_at'
  | 'registered_at'
  | 'subscribed_apps_at'
  | 'last_registration_error'
>;

export async function getWhatsAppConfig(
  context: TenantIdentity,
): Promise<WhatsAppConfigRow | null> {
  return withTenantTransaction(context, async (client) => {
    const result = await client.query<WhatsAppConfigRow>(
      'SELECT * FROM app.whatsapp_config WHERE account_id = $1',
      [context.accountId],
    );
    return result.rows[0] ?? null;
  });
}

export async function isWhatsAppPhoneNumberClaimedElsewhere(
  context: TenantIdentity,
  phoneNumberId: string,
): Promise<boolean> {
  return withTenantTransaction(context, async (client) => {
    const result = await client.query<{ claimed: boolean }>(
      'SELECT app.whatsapp_phone_number_claimed_elsewhere($1) AS claimed',
      [phoneNumberId],
    );
    return result.rows[0]?.claimed ?? false;
  });
}

export async function saveWhatsAppConfig(
  context: PostgresAccountContext,
  config: WhatsAppConfigUpdate,
): Promise<void> {
  await withTenantTransaction(context, (client) =>
    client.query(
      `INSERT INTO app.whatsapp_config (
         account_id, user_id, phone_number_id, waba_id, access_token,
         verify_token, status, connected_at, registered_at,
         subscribed_apps_at, last_registration_error
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11
       )
       ON CONFLICT (account_id) DO UPDATE SET
         phone_number_id = EXCLUDED.phone_number_id,
         waba_id = EXCLUDED.waba_id,
         access_token = EXCLUDED.access_token,
         verify_token = EXCLUDED.verify_token,
         status = EXCLUDED.status,
         connected_at = EXCLUDED.connected_at,
         registered_at = EXCLUDED.registered_at,
         subscribed_apps_at = EXCLUDED.subscribed_apps_at,
         last_registration_error = EXCLUDED.last_registration_error`,
      [
        context.accountId,
        context.userId,
        config.phone_number_id,
        config.waba_id,
        config.access_token,
        config.verify_token,
        config.status,
        config.connected_at,
        config.registered_at,
        config.subscribed_apps_at,
        config.last_registration_error,
      ],
    ),
  );
}

export async function deleteWhatsAppConfig(
  context: PostgresAccountContext,
): Promise<void> {
  await withTenantTransaction(context, (client) =>
    client.query(
      'DELETE FROM app.whatsapp_config WHERE account_id = $1',
      [context.accountId],
    ),
  );
}
