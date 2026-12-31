import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Cell, Experiment } from '../shared/contract.js';
import { digest } from './protocol.js';
import {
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

/** Raise this when the tables change, and migrate older data in the constructor. */
const SCHEMA = 2;

// One process, one connection. Each method does its database work without
// waiting in between, so two requests can never see half of a change.
// The second file is a process lease only.
export class SqliteStore implements Store {
  private readonly db: DatabaseSync;
  private readonly owner: DatabaseSync;
  private readonly entries = new Entries((id) => this.read(id));
  private closed = false;
  // One process owns this data, so the queue can live in memory. It does not survive a
  // restart: nothing on a laptop should start spending money by itself.
  private queue: string[] = [];
  private readonly leases = new Map<string, string>();
  readonly leaseMs = null;
  constructor(dir: string, recordings: string[] = []) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.owner = new DatabaseSync(join(dir, 'worker.sqlite'));
    try {
      this.owner.exec('BEGIN EXCLUSIVE');
    } catch {
      this.owner.close();
      throw Error('Another Agent Evals process owns this data directory.');
    }
    this.db = new DatabaseSync(join(dir, 'runs.sqlite'));
    try {
      const version = Number(this.db.prepare('PRAGMA user_version').get()!.user_version);
      if (version > SCHEMA)
        throw Error('This data was written by a newer version of Agent Evals. Upgrade the app.');
      this.db
        .exec(`PRAGMA user_version=${SCHEMA}; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS experiments(
     id TEXT PRIMARY KEY, request_key TEXT UNIQUE, request_hash TEXT NOT NULL,
     header TEXT NOT NULL, sample INTEGER NOT NULL, finished INTEGER NOT NULL,
     total INTEGER NOT NULL, delta REAL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS cells(
     experiment TEXT NOT NULL REFERENCES experiments(id), ordinal INTEGER NOT NULL,
     body TEXT NOT NULL,PRIMARY KEY (experiment,ordinal)
    ) STRICT;
    -- Added in version 2. Older data has no charges, so its past fees are not in the daily total.
    CREATE TABLE IF NOT EXISTS charges(
     experiment TEXT NOT NULL REFERENCES experiments(id), ordinal INTEGER NOT NULL,
     attempt INTEGER NOT NULL, day TEXT NOT NULL, usd REAL NOT NULL,
     PRIMARY KEY (experiment,ordinal,attempt)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS charges_day ON charges(day);`);
      for (const { header } of this.rows())
        if (isBusy(JSON.parse(header) as Experiment))
          this.end((JSON.parse(header) as Experiment).id, 'interrupted');
      for (const path of recordings) this.importRecording(path);
    } catch (e) {
      this.shut();
      throw e;
    }
  }
  private importRecording(path: string) {
    const { run, sha256 } = readRecording(path);
    const current = this.db.prepare('SELECT id FROM experiments WHERE id=?').get(run.id);
    if (!current) this.add(run, null, sha256, true);
    else if (digest(this.get(run.id)) !== sha256) throw Error(`Stored sample differs from ${path}`);
    // A study recorded on this machine becomes read-only evidence once it is published.
    else this.db.prepare('UPDATE experiments SET sample=1 WHERE id=?').run(run.id);
  }
  private shut() {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
    this.owner.close();
  }
  async close() {
    if (this.closed) return;
    for (const id of this.queue.splice(0)) this.end(id, 'interrupted');
    this.shut();
  }
  private transaction<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  private rows() {
    return this.db
      .prepare('SELECT header,sample,finished,total,delta FROM experiments ORDER BY rowid DESC')
      .all() as unknown as (Omit<ListRow, 'sample'> & { sample: number })[];
  }
  async list() {
    const rows = this.rows().map((row) => ({ ...row, sample: !!row.sample }));
    return Promise.all(rows.map((row) => this.entries.from(row)));
  }
  private get(id: string): Experiment {
    const row = this.db.prepare('SELECT header FROM experiments WHERE id=?').get(id);
    if (!row) throw new NotFoundException('Experiment not found.');
    const cells = this.db
      .prepare('SELECT body FROM cells WHERE experiment=? ORDER BY ordinal')
      .all(id);
    return {
      ...JSON.parse(String(row.header)),
      cells: cells.map((v) => JSON.parse(String(v.body))),
    };
  }
  async read(id: string) {
    return this.get(id);
  }
  private find(key: string, hash: string) {
    const row = this.db
      .prepare('SELECT id,request_hash FROM experiments WHERE request_key=?')
      .get(key) as unknown as { id: string; request_hash: string } | undefined;
    if (!row) return null;
    if (row.request_hash !== hash)
      throw new ConflictException('This request key already belongs to a different experiment.');
    return this.get(row.id);
  }
  async findRequest(key: string, hash: string) {
    return this.find(key, hash);
  }
  private add(run: Experiment, key: string | null, hash: string, sample: boolean) {
    const { header, finished, total, delta } = columns(run);
    this.transaction(() => {
      this.db
        .prepare('INSERT INTO experiments VALUES(?,?,?,?,?,?,?,?)')
        .run(run.id, key, hash, header, Number(sample), finished, total, delta);
      const add = this.db.prepare('INSERT INTO cells VALUES(?,?,?)');
      for (const c of run.cells) add.run(run.id, c.ordinal, JSON.stringify(c));
    });
  }
  async insert(run: Experiment, key: string, hash: string) {
    const prior = this.find(key, hash);
    if (prior) return prior;
    if (isBusy(run)) requireRoom(this.queue.length);
    this.add(run, key, hash, false);
    if (isBusy(run)) this.queue.push(run.id);
    return run;
  }
  private save(run: Experiment, changed: Cell[], reserve?: Reserve) {
    const { header, finished, delta } = columns(run);
    const updated = this.db
      .prepare('UPDATE experiments SET header=?,finished=?,delta=? WHERE id=? AND sample=0')
      .run(header, finished, delta, run.id);
    if (!updated.changes) throw new ConflictException('This recording cannot be changed.');
    const put = this.db.prepare('UPDATE cells SET body=? WHERE experiment=? AND ordinal=?');
    for (const c of changed) {
      if (!put.run(JSON.stringify(c), run.id, c.ordinal).changes) throw Error('Missing run');
    }
    const charge = this.db.prepare(
      'INSERT INTO charges VALUES(?,?,?,?,?) ON CONFLICT DO UPDATE SET usd=excluded.usd',
    );
    for (const c of charges(run, changed, reserve))
      charge.run(run.id, c.ordinal, c.attempt, c.day, c.usd);
  }
  private holds({ id, lease }: Claim) {
    return this.leases.get(id) === lease;
  }
  async claim() {
    const id = this.queue.shift();
    if (!id) return null;
    const lease = randomUUID();
    this.leases.set(id, lease);
    return { id, lease };
  }
  async renew(claim: Claim) {
    return this.holds(claim);
  }
  async release(claim: Claim) {
    if (!this.holds(claim)) return;
    this.leases.delete(claim.id);
    this.queue.unshift(claim.id);
  }
  async expire() {
    return [];
  }
  async waiting() {
    this.db.prepare('SELECT 1').get();
    return this.queue.length;
  }
  private spent() {
    const row = this.db
      .prepare('SELECT coalesce(sum(usd),0) AS usd FROM charges WHERE day=?')
      .get(today());
    return Number(row!.usd);
  }
  async spentToday() {
    return this.spent();
  }
  async transition(claim: Claim, next: Cell, reserve?: Reserve) {
    return this.transaction(() => {
      const run = this.get(claim.id);
      if (alreadySaved(run, next)) return true;
      if (!this.holds(claim) || !applyTransition(run, next)) return false;
      if (reserve) requireBudget(this.spent(), reserve);
      this.save(run, [next], reserve);
      if (!isBusy(run)) this.leases.delete(run.id);
      return true;
    });
  }
  async resume(id: string, seen: number) {
    return this.transaction(() => {
      const run = this.get(id);
      if (alreadyResumed(run, seen)) return false;
      const changed = applyResume(run);
      requireRoom(this.queue.length);
      this.save(run, changed);
      this.queue.push(id);
      return true;
    });
  }
  private end(id: string, reason: StopReason) {
    return this.transaction(() => {
      const run = this.get(id);
      if (isBusy(run)) this.save(run, applyStop(run, reason));
      this.queue = this.queue.filter((other) => other !== id);
      this.leases.delete(id);
      return run;
    });
  }
  async cancel(id: string) {
    return this.end(id, 'cancelled');
  }
  async stop(claim: Claim, reason: StopReason) {
    if (!this.holds(claim)) return false;
    this.end(claim.id, reason);
    return true;
  }
}
