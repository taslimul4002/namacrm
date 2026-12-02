import type { PoolClient } from 'pg';

import { getWorkerPool } from './worker-pool';

export async function withWorkerTenantTransaction<T>(
  accountId: string,
  operation: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getWorkerPool().connect();
  let inTransaction = false;

  try {
    await client.query('BEGIN');
    inTransaction = true;
    await client.query(
      'SELECT app.set_worker_tenant_context($1::uuid)',
      [accountId]
    );
    const result = await operation(client);
    await client.query('COMMIT');
    inTransaction = false;
    return result;
  } catch (error) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('[worker-tenant-transaction] rollback failed', {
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
