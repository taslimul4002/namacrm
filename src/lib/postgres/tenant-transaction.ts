import type { PoolClient } from 'pg';

import { getAppPool } from './app-pool';

export interface TenantIdentity {
  userId: string;
  accountId: string;
}

export async function withTenantTransaction<T>(
  identity: TenantIdentity,
  operation: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getAppPool().connect();
  let inTransaction = false;

  try {
    await client.query('BEGIN');
    inTransaction = true;
    await client.query('SELECT app.set_tenant_context($1::uuid, $2::uuid)', [
      identity.userId,
      identity.accountId,
    ]);

    const result = await operation(client);
    await client.query('COMMIT');
    inTransaction = false;
    return result;
  } catch (error) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('[tenant-transaction] rollback failed', {
          name:
            rollbackError instanceof Error
              ? rollbackError.name
              : 'UnknownError',
        });
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
