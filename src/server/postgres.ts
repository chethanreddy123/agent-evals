import pg from 'pg';
import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { Cell, Experiment } from '../shared/contract.js';
import { digest } from './protocol.js';
import { log } from './log.js';
import {
  Entries,
  alreadyResumed,
  applyResume,
  applyStop,
  applyTransition,
  columns,
  isBusy,
  readRecording,
  type ListRow,
  type StopReason,
  type Store,
} from './store.js';

/** Raise this when the tables change, and migrate older data in `prepare`. */
const SCHEMA = 1;
const UNIQUE_VIOLATION = '23505';

/** Driver messages can name the host, user or database, so only the code leaves this file. */
export class DatabaseError extends ServiceUnavailableException {
  constructor(readonly code: string) {
    super('The database is not available. Try again in a moment.');
  }
}
function hide(e: unknown): never {
  const code = String((e as { code?: unknown } | null)?.code ?? 'connection').replace(/\W/g, '');
  log('database_error', { code });
  throw new DatabaseError(code);
}
type Client = pg.PoolClient;
async function query<T extends pg.QueryResultRow>(
  client: pg.Pool | Client,
  text: string,
  values: unknown[] = [],
) {
  try {
    return await client.query<T>(text, values);
  } catch (e) {
    return hide(e);
  }
}

// JSON is stored as text, because the JSON types refuse some characters a model can return.
// Experiments are always locked before their runs are read, so two servers take turns.
export class PostgresStore implements Store {
  private readonly entries = new Entries((id) => this.read(id));
  private owner?: Client;
  private closed = false;
  private constructor(private readonly pool: pg.Pool) {}

  static async open(url: string, recordings: string[] = []) {
    const pool = new pg.Pool({
      connectionString: url,
      application_name: 'agent-evals',
      max: 8,
      connectionTimeoutMillis: 3000,
      query_timeout: 10000,
      statement_timeout: 10000,
      idle_in_transaction_session_timeout: 10000,
    });
    // An idle connection that drops must not stop the server. The pool opens another.
    pool.on('error', () => log('database_error', { code: 'idle_connection' }));
    const store = new PostgresStore(pool);
    try {
      await store.prepare(recordings);
      return store;
    } catch (e) {
      await store.close();
      throw e;
    }
  }
  private async prepare(recordings: string[]) {
    const files = recordings.map(readRecording);
    this.owner = await this.connect();
    const lock = await query<{ ok: boolean }>(
      this.owner,
      "SELECT pg_try_advisory_lock(hashtextextended('agent-evals:owner:' || current_schema(), 0)) AS ok",
    );
    if (!lock.rows[0]!.ok) throw Error('Another Agent Evals process owns this database.');
    await this.transaction(async (client) => {
      await query(client, 'CREATE TABLE IF NOT EXISTS schema_version(version INTEGER NOT NULL)');
      const found = await query<{ version: number }>(client, 'SELECT version FROM schema_version');
      const version = found.rows[0]?.version ?? 0;
      if (version > SCHEMA)
        throw Error('This data was written by a newer version of Agent Evals. Upgrade the app.');
      if (version < 1)
        await query(
          client,
          `CREATE TABLE experiments(
            seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE, id TEXT PRIMARY KEY,
            request_key TEXT UNIQUE, request_hash TEXT NOT NULL, header TEXT NOT NULL,
            status TEXT NOT NULL, sample BOOLEAN NOT NULL, finished INTEGER NOT NULL,
            total INTEGER NOT NULL, delta DOUBLE PRECISION
          );
          CREATE TABLE cells(
            experiment TEXT NOT NULL REFERENCES experiments(id), ordinal INTEGER NOT NULL,
            body TEXT NOT NULL, PRIMARY KEY (experiment, ordinal)
          );
          INSERT INTO schema_version VALUES (1)`,
        );
      for (const { run, sha256 } of files) {
        const current = await query(client, 'SELECT id FROM experiments WHERE id=$1', [run.id]);
        if (!current.rowCount) await this.add(client, run, null, sha256, true);
        else if (digest(await this.get(client, run.id)) !== sha256)
          throw Error(`Stored sample differs from ${run.id}`);
        // A study recorded here becomes read-only evidence once it is published.
        else await query(client, 'UPDATE experiments SET sample=true WHERE id=$1', [run.id]);
      }
    });
    const open = await query<{ id: string }>(
      this.pool,
      "SELECT id FROM experiments WHERE status IN ('queued','running')",
    );
    for (const { id } of open.rows) await this.interrupt(id, 'interrupted');
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.owner?.release(true);
    await this.pool.end();
  }

  private async connect() {
    try {
      return await this.pool.connect();
    } catch (e) {
      return hide(e);
    }
  }
  private async transaction<T>(fn: (client: Client) => Promise<T>) {
    const client = await this.connect();
    let broken = false;
    try {
      await query(client, 'BEGIN');
      const value = await fn(client);
      await query(client, 'COMMIT');
      return value;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => (broken = true));
      throw e;
    } finally {
      // A connection in an unknown state is thrown away, not reused.
      client.release(broken);
    }
  }

  async list() {
    const { rows } = await query<ListRow>(
      this.pool,
      'SELECT header,sample,finished,total,delta FROM experiments ORDER BY seq DESC',
    );
    const entries = [];
    for (const row of rows) entries.push(await this.entries.from(row));
    return entries;
  }
  /** One statement, so the header and the runs always belong together. */
  private async get(client: pg.Pool | Client, id: string): Promise<Experiment> {
    const { rows } = await query<{ header: string; cells: string }>(
      client,
      `SELECT header, (SELECT '[' || string_agg(body, ',' ORDER BY ordinal) || ']'
         FROM cells WHERE experiment = e.id) AS cells
       FROM experiments e WHERE id=$1`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException('Experiment not found.');
    return { ...JSON.parse(rows[0].header), cells: JSON.parse(rows[0].cells) };
  }
  read(id: string) {
    return this.get(this.pool, id);
  }
  /** Locks first and reads second, so the runs are never older than the lock. */
  private async locked(client: Client, id: string) {
    await query(client, 'SELECT id FROM experiments WHERE id=$1 FOR UPDATE', [id]);
    return this.get(client, id);
  }
  async findRequest(key: string, hash: string) {
    const { rows } = await query<{ id: string; request_hash: string }>(
      this.pool,
      'SELECT id,request_hash FROM experiments WHERE request_key=$1',
      [key],
    );
    if (!rows[0]) return null;
    if (rows[0].request_hash !== hash)
      throw new ConflictException('This request key already belongs to a different experiment.');
    return this.read(rows[0].id);
  }
  private async add(
    client: Client,
    run: Experiment,
    key: string | null,
    hash: string,
    sample: boolean,
  ) {
    const { header, finished, total, delta } = columns(run);
    await query(
      client,
      `INSERT INTO experiments(id,request_key,request_hash,header,status,sample,finished,total,delta)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [run.id, key, hash, header, run.status, sample, finished, total, delta],
    );
    await query(client, 'INSERT INTO cells SELECT $1, * FROM unnest($2::integer[], $3::text[])', [
      run.id,
      run.cells.map((c) => c.ordinal),
      run.cells.map((c) => JSON.stringify(c)),
    ]);
  }
  async insert(run: Experiment, key: string, hash: string) {
    try {
      await this.transaction((client) => this.add(client, run, key, hash, false));
      return run;
    } catch (e) {
      // Another server saved the same request first.
      const prior =
        e instanceof DatabaseError && e.code === UNIQUE_VIOLATION
          ? await this.findRequest(key, hash)
          : null;
      if (prior) return prior;
      throw e;
    }
  }
  private async save(client: Client, run: Experiment, changed: Cell[]) {
    const { header, finished, delta } = columns(run);
    const updated = await query(
      client,
      'UPDATE experiments SET header=$2,status=$3,finished=$4,delta=$5 WHERE id=$1 AND NOT sample',
      [run.id, header, run.status, finished, delta],
    );
    if (!updated.rowCount) throw new ConflictException('This recording cannot be changed.');
    const put = await query(
      client,
      `UPDATE cells SET body=new.body FROM unnest($2::integer[], $3::text[]) AS new(ordinal, body)
       WHERE experiment=$1 AND cells.ordinal=new.ordinal`,
      [run.id, changed.map((c) => c.ordinal), changed.map((c) => JSON.stringify(c))],
    );
    if (put.rowCount !== changed.length) throw Error('Missing run');
  }
  transition(id: string, next: Cell) {
    return this.transaction(async (client) => {
      const run = await this.locked(client, id);
      if (!applyTransition(run, next)) return false;
      await this.save(client, run, [next]);
      return true;
    });
  }
  resume(id: string, seen: number) {
    return this.transaction(async (client) => {
      const run = await this.locked(client, id);
      if (alreadyResumed(run, seen)) return false;
      await this.save(client, run, applyResume(run));
      return true;
    });
  }
  interrupt(id: string, reason: StopReason) {
    return this.transaction(async (client) => {
      const run = await this.locked(client, id);
      if (isBusy(run)) await this.save(client, run, applyStop(run, reason));
      return run;
    });
  }
  async ping() {
    await query(this.pool, 'SELECT 1');
  }
}
