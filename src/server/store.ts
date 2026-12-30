import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Cell, Experiment, ListEntry, Summary, Telemetry } from '../shared/contract.js';
import { unfinishedCells } from '../shared/contract.js';
import { chargedCost, pairRows, summarize, telemetry } from '../shared/analysis.js';
import { digest, now, verifyRecording } from './protocol.js';

interface RecordRow {
  header: string;
  sample: number;
  finished: number;
  total: number;
  delta: number | null;
}
interface KeyRow {
  id: string;
  request_hash: string;
}
/** Recorded evidence shipped with the repository, in a stable order. */
export function recordedEvidence(root = 'evidence'): string[] {
  const studies = join(root, 'studies');
  return [
    join(root, 'experiment.json'),
    ...(existsSync(studies) ? readdirSync(studies).sort() : [])
      .filter((name) => name.endsWith('.json'))
      .map((name) => join(studies, name)),
  ];
}
/** Raise this when the tables change, and migrate older data in the constructor. */
const SCHEMA = 1;
type Header = Omit<Experiment, 'cells'>;
function summary(run: Experiment) {
  if (run.status !== 'complete') return null;
  const rows = pairRows(run);
  return rows.reduce((sum, row) => sum + row.delta!, 0) / rows.length;
}

// A short write transaction encloses each visible transition. No transaction
// is held open while the model runs. The second file is a process lease only.
export class Store {
  private readonly db: DatabaseSync;
  private readonly owner: DatabaseSync;
  private closed = false;
  // Completed experiments never change, so each comparison is computed once.
  private readonly summaries = new Map<string, Summary | null>();
  private summaryOf(id: string) {
    let value = this.summaries.get(id);
    if (value === undefined) {
      value = summarize(this.read(id));
      this.summaries.set(id, value);
    }
    return value;
  }
  // Recomputed only when a run finishes or the experiment changes state.
  private readonly usage = new Map<string, { key: string; value: Telemetry | null }>();
  private telemetryOf(run: Header, finished: number) {
    const key = [run.status, finished, run.resumedAt?.length ?? 0].join();
    let entry = this.usage.get(run.id);
    if (entry?.key !== key) {
      entry = { key, value: telemetry(this.read(run.id)) };
      this.usage.set(run.id, entry);
    }
    return entry.value;
  }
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
    ) STRICT;`);
      for (const entry of this.list()) {
        if (entry.status === 'queued' || entry.status === 'running')
          this.interrupt(entry.id, 'interrupted');
      }
      for (const path of recordings) this.importRecording(path);
    } catch (e) {
      this.close();
      throw e;
    }
  }
  // Supplied evidence is checked on every start and can never be edited.
  private importRecording(path: string) {
    const data = JSON.parse(readFileSync(path, 'utf8')) as { sha256: string; run: Experiment };
    if (digest(data.run) !== data.sha256) throw Error(`Unexpected recording digest in ${path}`);
    verifyRecording(data.run);
    const current = this.db.prepare('SELECT id FROM experiments WHERE id=?').get(data.run.id);
    if (!current) this.insert(data.run, null, data.sha256, true);
    else if (digest(this.read(data.run.id)) !== data.sha256)
      throw Error(`Stored sample differs from ${path}`);
    // A study recorded on this machine becomes read-only evidence once it is published.
    else this.db.prepare('UPDATE experiments SET sample=1 WHERE id=?').run(data.run.id);
  }
  close() {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
      this.owner.close();
    }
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
  list(): ListEntry[] {
    const records = this.db
      .prepare('SELECT header,sample,finished,total,delta FROM experiments ORDER BY rowid DESC')
      .all() as unknown as RecordRow[];
    return records.map((row) => {
      const run = JSON.parse(row.header) as Header;
      return {
        id: run.id,
        mode: run.mode,
        name: run.spec.name,
        createdAt: run.createdAt,
        status: run.status,
        tasks: run.spec.tasks.length,
        sample: !!row.sample,
        finished: row.finished,
        total: row.total,
        delta: row.delta,
        summary: run.status === 'complete' ? this.summaryOf(run.id) : null,
        telemetry: this.telemetryOf(run, row.finished),
      };
    });
  }
  read(id: string): Experiment {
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
  findRequest(key: string, hash: string) {
    const row = this.db
      .prepare('SELECT id,request_hash FROM experiments WHERE request_key=?')
      .get(key) as unknown as KeyRow | undefined;
    if (!row) return null;
    if (row.request_hash !== hash)
      throw new ConflictException('This request key already belongs to a different experiment.');
    return this.read(row.id);
  }
  insert(run: Experiment, key: string | null, hash: string, sample = false) {
    const { cells, ...header } = run;
    this.transaction(() => {
      this.db
        .prepare('INSERT INTO experiments VALUES(?,?,?,?,?,?,?,?)')
        .run(
          run.id,
          key,
          hash,
          JSON.stringify(header),
          Number(sample),
          cells.filter((c) => c.state === 'complete').length,
          cells.length,
          summary(run),
        );
      const add = this.db.prepare('INSERT INTO cells VALUES(?,?,?)');
      for (const c of cells) add.run(run.id, c.ordinal, JSON.stringify(c));
    });
  }
  private save(run: Experiment, changed: Cell[]) {
    const { cells, ...header } = run;
    const finished = cells.filter((c) => c.state === 'complete' || c.state === 'error').length;
    const updated = this.db
      .prepare('UPDATE experiments SET header=?,finished=?,delta=? WHERE id=? AND sample=0')
      .run(JSON.stringify(header), finished, summary(run), run.id);
    if (!updated.changes) throw new ConflictException('This recording cannot be changed.');
    const put = this.db.prepare('UPDATE cells SET body=? WHERE experiment=? AND ordinal=?');
    for (const c of changed) {
      if (!put.run(JSON.stringify(c), run.id, c.ordinal).changes) throw Error('Missing run');
    }
  }
  transition(id: string, next: Cell) {
    return this.transaction(() => {
      const run = this.read(id);
      if (!['queued', 'running'].includes(run.status)) return false;
      const prev = run.cells[next.ordinal - 1];
      if (
        !prev ||
        prev.taskId !== next.taskId ||
        prev.side !== next.side ||
        prev.repeat !== next.repeat ||
        !(prev.state === 'queued'
          ? next.state === 'running'
          : prev.state === 'running' && ['complete', 'error'].includes(next.state))
      )
        throw new ConflictException('Invalid run transition.');
      run.cells[next.ordinal - 1] = next;
      const pending = run.cells.some((c) => c.state === 'queued' || c.state === 'running');
      run.status = pending
        ? 'running'
        : run.cells.every((c) => c.state === 'complete')
          ? 'complete'
          : 'incomplete';
      if (!pending) run.endedAt = now();
      this.save(run, [next]);
      return true;
    });
  }
  /** Puts unfinished runs back in the plan. Graded answers stay exactly as they were. */
  resume(id: string) {
    return this.transaction(() => {
      const run = this.read(id);
      const changed = unfinishedCells(run);
      if (!changed.length) throw new ConflictException('There is nothing left to resume.');
      run.replacedUsd =
        (run.replacedUsd ?? 0) + changed.reduce((sum, c) => sum + chargedCost(run, c), 0);
      run.replaced ??= { baseline: 0, candidate: 0 };
      for (const c of changed)
        if (c.error && ['timeout', 'engine', 'provider'].includes(c.error.kind))
          run.replaced[c.side]++;
      for (const c of changed)
        Object.assign(c, {
          state: 'queued',
          startedAt: null,
          latencyMs: null,
          answer: null,
          score: null,
          error: null,
          trace: null,
        } satisfies Partial<Cell>);
      run.status = 'queued';
      run.endedAt = null;
      run.resumedAt = [...(run.resumedAt ?? []), now()];
      this.save(run, changed);
      return run;
    });
  }
  /** Throws if the database cannot be read. */
  ping() {
    this.db.prepare('SELECT 1').get();
  }
  interrupt(id: string, reason: 'interrupted' | 'cancelled' | 'unavailable' | 'budget') {
    return this.transaction(() => {
      const run = this.read(id);
      if (run.status !== 'queued' && run.status !== 'running') return run;
      const changed = run.cells.filter((c) => c.state === 'queued' || c.state === 'running');
      const messages = {
        interrupted: 'The server stopped before this run finished.',
        cancelled: 'Cancelled by the operator.',
        unavailable:
          'Stopped after consecutive engine errors. Check the model server before retrying.',
        budget: 'Stopped at the spending limit. Raise EVAL_BUDGET_USD to continue.',
      };
      for (const c of changed) {
        c.state = reason === 'interrupted' && c.state === 'running' ? 'error' : 'cancelled';
        c.error = { kind: reason, message: messages[reason] };
      }
      run.status = reason === 'cancelled' ? 'cancelled' : 'incomplete';
      run.endedAt = now();
      this.save(run, changed);
      return run;
    });
  }
}
