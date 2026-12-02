import { Pool } from 'pg';

let pool: Pool | undefined;

export function getWorkerPool(): Pool {
  if (pool) return pool;

  const connectionString = process.env.WORKER_DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error(
      'WORKER_DATABASE_URL must be configured for PostgreSQL background work'
    );
  }

  pool = new Pool({
    connectionString,
    options: '-c search_path=app',
    max: 5,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });

  pool.on('error', (error) => {
    console.error('[worker-pool] idle connection error', {
      name: error.name,
      code:
        'code' in error && typeof error.code === 'string'
          ? error.code
          : undefined,
    });
  });

  return pool;
}
