import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { config } from './config.ts';

export type Queryable = Pick<pg.Pool | pg.PoolClient, 'query'>;

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 20 });

/** Executa fn numa transação; faz rollback em erro. */
export async function withTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function migrate(): Promise<void> {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  // Lock consultivo evita corrida se dois processos aplicarem o schema ao mesmo tempo.
  await withTx(async (c) => {
    await c.query('SELECT pg_advisory_xact_lock(42)');
    await c.query(sql);
  });
}
