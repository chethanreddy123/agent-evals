// The same storage and API tests run on SQLite, or on Postgres when
// TEST_DATABASE_URL is set. Each test gets its own folder or its own schema.
import { mkdtempSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { openStore } from '../src/server/store.js';

const server = process.env.TEST_DATABASE_URL || null;
export const onPostgres = server !== null;

async function admin(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query(sql)).rows as Record<string, unknown>[];
  } finally {
    await client.end();
  }
}
export async function testDatabase() {
  const data = mkdtempSync(join(tmpdir(), 'agent-store-'));
  const schema = 't_' + randomBytes(8).toString('hex');
  let databaseUrl: string | null = null;
  if (server) {
    await admin(server, `CREATE SCHEMA ${schema}`);
    const url = new URL(server);
    url.searchParams.set('options', `-c search_path=${schema}`);
    databaseUrl = url.href;
  }
  return {
    databaseUrl,
    open: (recordings: string[] = [], leaseMs?: number) =>
      openStore({ data, databaseUrl }, recordings, leaseMs),
    /** Runs SQL behind the app's back, to set up a damaged or unusual state. */
    async sql(text: string) {
      if (databaseUrl) return admin(databaseUrl, text);
      const db = new DatabaseSync(join(data, 'runs.sqlite'));
      try {
        return db.prepare(text).all() as Record<string, unknown>[];
      } finally {
        db.close();
      }
    },
    async remove() {
      rmSync(data, { recursive: true, force: true });
      if (server) await admin(server, `DROP SCHEMA ${schema} CASCADE`);
    },
  };
}
