import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _scrapediaPgPool: Pool | undefined;
}

export function isPostgresConfigured(): boolean {
  return Boolean(process.env.PGHOST);
}

export function getPgPool(): Pool | null {
  if (!isPostgresConfigured()) {
    return null;
  }

  if (!global._scrapediaPgPool) {
    global._scrapediaPgPool = new Pool({
      host: process.env.PGHOST,
      port: Number(process.env.PGPORT || 5432),
      user: process.env.PGUSER || 'postgres',
      password: process.env.PGPASSWORD || '',
      database: process.env.PGDATABASE || 'scrapedia',
      max: 10,
      connectionTimeoutMillis: 10000,
    });

    global._scrapediaPgPool.on('error', (err) => {
      console.error('Unexpected PostgreSQL pool error:', err.message);
    });
  }

  return global._scrapediaPgPool;
}

export function getDrizzleDb() {
  const pool = getPgPool();
  if (!pool) return null;
  return drizzle(pool, { schema });
}
