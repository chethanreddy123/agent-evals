import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Cell, Experiment } from '../shared/contract.js';
import { digest } from './protocol.js';
import { log } from './log.js';
import {
  DatabaseError,
  Entries,
  alreadyResumed,
  alreadySaved,
  applyResume,
  applyStop,
  applyTransition,
  charges,
  columns,
  isBusy,
  readRecording,
  requireBudget,
  requireRoom,
  today,
  type Claim,
  type Reserve,
  type ListRow,
  type StopReason,
  type Store,
} from './store.js';

/** One step per version. Add a step when the tables change, and never edit an old one. */
const MIGRATIONS = [
  `CREATE TABLE experiments(
    seq BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE, id TEXT PRIMARY KEY,
    request_key TEXT UNIQUE, request_hash TEXT NOT NULL, header TEXT NOT NULL,
    status TEXT NOT NULL, position BIGINT, lease TEXT, lease_until TIMESTAMPTZ,
    sample BOOLEAN NOT NULL, finished INTEGER NOT NULL, total INTEGER NOT NULL,
    delta DOUBLE PRECISION
  );
  CREATE TABLE cells(
    experiment TEXT NOT NULL REFERENCES experiments(id), ordinal INTEGER NOT NULL,
    body TEXT NOT NULL, PRIMARY KEY (experiment, ordinal)
  );
  CREATE SEQUENCE queue_position;
  CREATE INDEX waiting ON experiments(position) WHERE status = 'queued';
  CREATE INDEX leased ON experiments(lease_until) WHERE status = 'running'`,
  `CREATE TABLE charges(
    experiment TEXT NOT NULL REFERENCES experiments(id), ordinal INTEGER NOT NULL,
    attempt INTEGER NOT NULL, day TEXT NOT NULL, usd DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (experiment, ordinal, attempt)
  );
  CREATE INDEX charges_day ON charges(day)`,
];
/** A server that stays silent this long has lost its experiment. */
const LEASE_MS = 30000;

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
// Several servers may share one database. Three rules keep them apart:
// 1. An experiment is locked before its runs are read, so two servers take turns.
// 2. A worker may write only while it holds a valid lease, checked under that lock.
// 3. Only the database clock decides whether a lease is still valid.
// Locks are always taken in this order: the experiment, then the queue or the budget.
export class PostgresStore implements Store {
  private readonly entries = new Entries((id) => this.read(id));
  private closed = false;
  private constructor(
    private readonly pool: pg.Pool,
    readonly leaseMs: number,
  ) {}

  static async open(url: string, recordings: string[] = [], leaseMs = LEASE_MS) {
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
    // The same for one that drops between two statements. Its next statement fails instead.
    pool.on('connect', (client) => client.on('error', () => {}));
    const store = new PostgresStore(pool, leaseMs);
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
    // Servers that start together set up the tables one after another.
    await this.transaction(async (client) => {
      await this.exclusive(client, 'schema');
      await query(client, 'CREATE TABLE IF NOT EXISTS schema_version(version INTEGER NOT NULL)');
      const found = await query<{ version: number }>(client, 'SELECT version FROM schema_version');
      const version = found.rows[0]?.version ?? 0;
      if (version > MIGRATIONS.length)
        throw Error('This data was written by a newer version of Agent Evals. Upgrade the app.');
      for (const step of MIGRATIONS.slice(version)) await query(client, step);
      await query(client, 'DELETE FROM schema_version');
      await query(client, 'INSERT INTO schema_version VALUES ($1)', [MIGRATIONS.length]);
      for (const { run, sha256 } of files) {
        const current = await query(client, 'SELECT id FROM experiments WHERE id=$1', [run.id]);
        if (!current.rowCount) await this.add(client, run, null, sha256, true);
        else if (digest(await this.get(client, run.id)) !== sha256)
          throw Error(`Stored sample differs from ${run.id}`);
        // A study recorded here becomes read-only evidence once it is published.
        else await query(client, 'UPDATE experiments SET sample=true WHERE id=$1', [run.id]);
      }
    });
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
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
  /** One server at a time, until the transaction ends. */
  private exclusive(client: Client, name: 'schema' | 'queue' | 'budget') {
    return query(
      client,
      "SELECT pg_advisory_xact_lock(hashtextextended('agent-evals:' || current_schema() || ':' || $1, 0))",
      [name],
    );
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
  /** Call only while the experiment is locked. Nobody can take it over until the lock ends. */
  private async holds(client: Client, { id, lease }: Claim) {
    const { rowCount } = await query(
      client,
      'SELECT 1 FROM experiments WHERE id=$1 AND lease=$2 AND lease_until > clock_timestamp()',
      [id, lease],
    );
    return rowCount === 1;
  }
  private async find(client: pg.Pool | Client, key: string, hash: string) {
    const { rows } = await query<{ id: string; request_hash: string }>(
      client,
      'SELECT id,request_hash FROM experiments WHERE request_key=$1',
      [key],
    );
    if (!rows[0]) return null;
    if (rows[0].request_hash !== hash)
      throw new ConflictException('This request key already belongs to a different experiment.');
    return this.get(client, rows[0].id);
  }
  findRequest(key: string, hash: string) {
    return this.find(this.pool, key, hash);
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
      `INSERT INTO experiments(id,request_key,request_hash,header,status,sample,finished,total,delta,position)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9, CASE WHEN $5='queued' THEN nextval('queue_position') END)`,
      [run.id, key, hash, header, run.status, sample, finished, total, delta],
    );
    await query(client, 'INSERT INTO cells SELECT $1, * FROM unnest($2::integer[], $3::text[])', [
      run.id,
      run.cells.map((c) => c.ordinal),
      run.cells.map((c) => JSON.stringify(c)),
    ]);
  }
  insert(run: Experiment, key: string, hash: string) {
    return this.transaction(async (client) => {
      // The same request may reach two servers at once. The second waits here and finds the first.
      await this.exclusive(client, 'queue');
      const prior = await this.find(client, key, hash);
      if (prior) return prior;
      if (isBusy(run)) requireRoom(await this.count(client));
      await this.add(client, run, key, hash, false);
      return run;
    });
  }
  private async save(client: Client, run: Experiment, changed: Cell[], reserve?: Reserve) {
    const { header, finished, delta } = columns(run);
    const updated = await query(
      client,
      `UPDATE experiments SET header=$2,status=$3,finished=$4,delta=$5,
         lease=CASE WHEN $6 THEN lease END WHERE id=$1 AND NOT sample`,
      [run.id, header, run.status, finished, delta, isBusy(run)],
    );
    if (!updated.rowCount) throw new ConflictException('This recording cannot be changed.');
    const put = await query(
      client,
      `UPDATE cells SET body=new.body FROM unnest($2::integer[], $3::text[]) AS new(ordinal, body)
       WHERE experiment=$1 AND cells.ordinal=new.ordinal`,
      [run.id, changed.map((c) => c.ordinal), changed.map((c) => JSON.stringify(c))],
    );
    if (put.rowCount !== changed.length) throw Error('Missing run');
    const costs = charges(run, changed, reserve);
    if (costs.length)
      await query(
        client,
        `INSERT INTO charges SELECT $1, * FROM
           unnest($2::integer[], $3::integer[], $4::text[], $5::double precision[])
         ON CONFLICT (experiment, ordinal, attempt) DO UPDATE SET usd=excluded.usd`,
        [
          run.id,
          costs.map((c) => c.ordinal),
          costs.map((c) => c.attempt),
          costs.map((c) => c.day),
          costs.map((c) => c.usd),
        ],
      );
  }
  resume(id: string, seen: number) {
    return this.transaction(async (client) => {
      const run = await this.locked(client, id);
      if (alreadyResumed(run, seen)) return false;
      const changed = applyResume(run);
      await this.exclusive(client, 'queue');
      requireRoom(await this.count(client));
      await this.save(client, run, changed);
      await query(
        client,
        "UPDATE experiments SET position=nextval('queue_position'), lease=NULL WHERE id=$1",
        [id],
      );
      return true;
    });
  }
  cancel(id: string) {
    return this.transaction(async (client) => {
      const run = await this.locked(client, id);
      if (isBusy(run)) await this.save(client, run, applyStop(run, 'cancelled'));
      return run;
    });
  }

  async claim() {
    const lease = randomUUID();
    // A server that stopped between claiming and starting has spent nothing, so its
    // experiment simply goes to the next server.
    const { rows } = await query<{ id: string }>(
      this.pool,
      `UPDATE experiments SET lease=$1, lease_until=clock_timestamp() + $2 * interval '1 ms'
       WHERE id = (
         SELECT id FROM experiments
         WHERE status='queued' AND (lease IS NULL OR lease_until <= clock_timestamp())
         ORDER BY position LIMIT 1 FOR UPDATE SKIP LOCKED
       ) RETURNING id`,
      [lease, this.leaseMs],
    );
    return rows[0] ? { id: rows[0].id, lease } : null;
  }
  async renew({ id, lease }: Claim) {
    const { rowCount } = await query(
      this.pool,
      `UPDATE experiments SET lease_until=clock_timestamp() + $3 * interval '1 ms'
       WHERE id=$1 AND lease=$2 AND lease_until > clock_timestamp()`,
      [id, lease, this.leaseMs],
    );
    return rowCount === 1;
  }
  async release({ id, lease }: Claim) {
    await query(
      this.pool,
      "UPDATE experiments SET lease=NULL WHERE id=$1 AND lease=$2 AND status='queued'",
      [id, lease],
    );
  }
  private async spent(client: pg.Pool | Client) {
    const { rows } = await query<{ usd: number }>(
      client,
      'SELECT coalesce(sum(usd), 0) AS usd FROM charges WHERE day=$1',
      [today()],
    );
    return rows[0]!.usd;
  }
  spentToday() {
    return this.spent(this.pool);
  }
  transition(claim: Claim, next: Cell, reserve?: Reserve) {
    return this.transaction(async (client) => {
      const run = await this.locked(client, claim.id);
      if (alreadySaved(run, next)) return true;
      if (!(await this.holds(client, claim)) || !applyTransition(run, next)) return false;
      if (reserve) {
        // Two runs that start together are checked one after the other, so both cannot take
        // the last of the money.
        await this.exclusive(client, 'budget');
        requireBudget(await this.spent(client), reserve);
      }
      await this.save(client, run, [next], reserve);
      return true;
    });
  }
  stop(claim: Claim, reason: StopReason) {
    return this.transaction(async (client) => {
      const run = await this.locked(client, claim.id);
      if (!(await this.holds(client, claim)) || !isBusy(run)) return false;
      await this.save(client, run, applyStop(run, reason));
      return true;
    });
  }
  async expire() {
    const ids: string[] = [];
    for (;;) {
      const id = await this.transaction(async (client) => {
        const { rows } = await query<{ id: string }>(
          client,
          `SELECT id FROM experiments
           WHERE status='running' AND (lease IS NULL OR lease_until <= clock_timestamp())
           LIMIT 1 FOR UPDATE SKIP LOCKED`,
        );
        if (!rows[0]) return null;
        const run = await this.get(client, rows[0].id);
        await this.save(client, run, applyStop(run, 'interrupted'));
        return run.id;
      });
      if (!id) return ids;
      ids.push(id);
    }
  }
  private async count(client: pg.Pool | Client) {
    const { rows } = await query<{ n: number }>(
      client,
      `SELECT count(*)::integer AS n FROM experiments
       WHERE status='queued' AND (lease IS NULL OR lease_until <= clock_timestamp())`,
    );
    return rows[0]!.n;
  }
  waiting() {
    return this.count(this.pool);
  }
}
