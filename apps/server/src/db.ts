import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

export const db = new pg.Pool({ max: 8, connectionTimeoutMillis: 3000, statement_timeout: 7000 });
db.on('error', () => console.error('{"service":"db-client","event":"idle_connection_lost"}'));

export async function migrate(): Promise<number> {
  const dir = new URL('../../../infra/migrations/', import.meta.url);
  const files = (await readdir(dir)).filter((file) => /^\d{3}_[a-z_]+\.sql$/.test(file)).sort();
  const client = await db.connect();
  let applied = 0;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(91804512)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const existing = await client.query<{ name: string }>('SELECT name FROM schema_migrations');
    const seen = new Set(existing.rows.map(({ name }) => name));
    for (const file of files) {
      if (seen.has(file)) continue;
      await client.query(await readFile(new URL(file, dir), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      applied++;
    }
    await client.query('COMMIT');
    return applied;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
