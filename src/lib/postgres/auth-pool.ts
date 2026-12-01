import { Pool } from 'pg';

let pool: Pool | undefined;

export function getAuthPool(): Pool {
  if (pool) return pool;

  const connectionString = process.env.AUTH_DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('AUTH_DATABASE_URL must be configured for PostgreSQL auth');
  }

  pool = new Pool({
    connectionString,
    options: '-c search_path=app',
    max: 5,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 30_000,
  });

  pool.on('error', (error) => {
    console.error('[auth-pool] idle connection error', {
      name: error.name,
      code:
        'code' in error && typeof error.code === 'string'
          ? error.code
          : undefined,
    });
  });

  return pool;
}
