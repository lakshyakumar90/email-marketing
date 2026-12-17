import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type Database = NodePgDatabase<typeof schema>;

export function createDbClient(connectionString: string): { db: Database; pool: Pool } {
  const pool = new Pool({
    connectionString,
    max: 12,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  // Idle connections can be dropped during a database restart. The pool
  // removes them automatically. Never log the client or connection string.
  pool.on('error', () => console.warn('Idle PostgreSQL connection closed'));
  const db = drizzle(pool, { schema });
  return { db, pool };
}
