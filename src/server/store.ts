import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  ConflictException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Cell, Experiment, ListEntry, Summary, Telemetry } from '../shared/contract.js';
import { unfinishedCells } from '../shared/contract.js';
import { chargedCost, pairRows, summarize, telemetry } from '../shared/analysis.js';
import { digest, now, verifyRecording } from './protocol.js';
import type { Settings } from './settings.js';

export type StopReason =
  'interrupted' | 'cancelled' | 'unavailable' | 'budget' | 'daily' | 'settings';

/** Driver messages can name the host, user or database, so only a code is kept. */
export class DatabaseError extends ServiceUnavailableException {
  constructor(readonly code: string) {
    super('The database is not available. Try again in a moment.');
  }
}

const MAX_WAITING = 10;
export function requireRoom(waiting: number) {
  if (waiting >= MAX_WAITING)
    throw new HttpException(
      `The queue is full. Wait for one of the ${MAX_WAITING} waiting experiments to start.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
}

/** Money set aside for one run before it starts, and the most all experiments may spend in a day. */
export interface Reserve {
  usd: number;
  dailyUsd: number | null;
}
/** Starting this run could pass the daily limit. Nothing was written. */
export class DailyLimitReached extends Error {}
export function requireBudget(spentToday: number, { usd, dailyUsd }: Reserve) {
  // A model without a price is free, so it is never held back.
  if (dailyUsd !== null && usd > 0 && spentToday + usd > dailyUsd) throw new DailyLimitReached();
}
/** Days start at 00:00 UTC on every server. */
export const today = () => now().slice(0, 10);
/**
 * What each changed run costs, for the daily total. A running one counts as the money set aside
 * for it, so a crash leaves a charge behind. A repeated run gets a new charge next to the old one.
 */
export function charges(run: Experiment, changed: Cell[], reserve?: Reserve) {
  return changed
    .filter((c) => c.startedAt)
    .map((c) => ({
      ordinal: c.ordinal,
      attempt: run.resumedAt?.length ?? 0,
      day: c.startedAt!.slice(0, 10),
      usd: c.state === 'running' ? (reserve?.usd ?? 0) : chargedCost(run, c),
    }));
}

/** The right to run one experiment. Every claim has a new lease, so an old one stops working. */
export interface Claim {
  id: string;
  lease: string;
}

/**
 * Where experiments are kept. SQLite serves one process with nothing to install.
 * Postgres is used when DATABASE_URL is set. Each method is one short transaction,
 * and none is held open while a model runs.
 */
export interface Store {
  list(): Promise<ListEntry[]>;
  read(id: string): Promise<Experiment>;
  /** The experiment an earlier request with this key created, or null. */
  findRequest(key: string, hash: string): Promise<Experiment | null>;
  /**
   * Saves a new experiment and puts it in the queue, or returns the one this key already created.
   * Refused when the queue is full.
   */
  insert(run: Experiment, key: string, hash: string): Promise<Experiment>;
  /**
   * Puts unfinished runs back in the plan and the experiment at the end of the queue.
   * Graded answers stay exactly as they were. False if someone else resumed it since the caller saw it resumed `seen` times.
   */
  resume(id: string, seen: number): Promise<boolean>;
  /** Stops a waiting or running experiment, whichever server has it. */
  cancel(id: string): Promise<Experiment>;

  /** How long a claim lasts without `renew`. Null if this process is the only one. */
  readonly leaseMs: number | null;
  /** Takes the oldest waiting experiment. No two callers ever get the same one. */
  claim(): Promise<Claim | null>;
  /** False if the claim is no longer valid. The caller must stop working on it. */
  renew(claim: Claim): Promise<boolean>;
  /** Gives back an experiment that was claimed and not started. */
  release(claim: Claim): Promise<void>;
  /**
   * Saves one step of one run. False, with nothing written, if the claim is no longer valid.
   * Starting a run with `reserve` throws DailyLimitReached if it might not fit in today's limit.
   */
  transition(claim: Claim, next: Cell, reserve?: Reserve): Promise<boolean>;
  /** Stops the experiment. False, with nothing written, if the claim is no longer valid. */
  stop(claim: Claim, reason: StopReason): Promise<boolean>;
  /** Stops experiments whose server disappeared while running them, and returns their IDs. */
  expire(): Promise<string[]>;
  /** Model fees of all experiments since 00:00 UTC, including money set aside for running ones. */
  spentToday(): Promise<number>;
  /** Experiments no server has taken yet. Throws if the database cannot be read. */
  waiting(): Promise<number>;
  close(): Promise<void>;
}

/** Opens the configured database. The Postgres driver is loaded only when it is used. */
export async function openStore(
  { data, databaseUrl }: Pick<Settings, 'data' | 'databaseUrl'>,
  recordings: string[] = [],
  leaseMs?: number,
): Promise<Store> {
  if (databaseUrl) {
    const { PostgresStore } = await import('./postgres.js');
    return PostgresStore.open(databaseUrl, recordings, leaseMs);
  }
  const { SqliteStore } = await import('./sqlite.js');
  return new SqliteStore(data, recordings);
}

const recordingsIn = (folder: string) =>
  (existsSync(folder) ? readdirSync(folder).sort() : [])
    .filter((name) => name.endsWith('.json'))
    .map((name) => join(folder, name));
/** The appointment desk comparisons, all on the same 24 tasks, in a stable order. */
export const recordedEvidence = (root = 'evidence') => [
  join(root, 'experiment.json'),
  ...recordingsIn(join(root, 'studies')),
];
/** Every recording the app shows. The online store is a second job with its own tasks. */
export const allEvidence = (root = 'evidence') => [
  ...recordingsIn(join(root, 'store-support')),
  ...recordedEvidence(root),
];
/** Supplied evidence is checked on every start and can never be edited. */
export function readRecording(path: string) {
  const data = JSON.parse(readFileSync(path, 'utf8')) as { sha256: string; run: Experiment };
  if (digest(data.run) !== data.sha256) throw Error(`Unexpected recording digest in ${path}`);
  verifyRecording(data.run);
  return data;
}

// The rules below decide what may change. Both databases apply them inside a transaction.

export const isBusy = (run: Pick<Experiment, 'status'>) =>
  run.status === 'queued' || run.status === 'running';

/** The same finished run may be sent twice, when a reply from the database was lost. */
export const alreadySaved = (run: Experiment, next: Cell) =>
  ['complete', 'error'].includes(next.state) &&
  isDeepStrictEqual(run.cells[next.ordinal - 1], next);

/** Applies one step to the experiment, or returns false if it has already stopped. */
export function applyTransition(run: Experiment, next: Cell) {
  if (!isBusy(run)) return false;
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
  return true;
}

/** True if the experiment was already resumed after the caller looked at it. */
export const alreadyResumed = (run: Experiment, seen: number) =>
  isBusy(run) || (run.resumedAt?.length ?? 0) !== seen;
/** Returns the runs to repeat. Changes no graded answer. */
export function applyResume(run: Experiment) {
  const changed = unfinishedCells(run);
  if (!changed.length) throw new ConflictException('There is nothing left to resume.');
  run.replacedUsd =
    (run.replacedUsd ?? 0) + changed.reduce((sum, c) => sum + chargedCost(run, c), 0);
  run.replaced ??= { baseline: 0, candidate: 0 };
  for (const c of changed)
    if (c.error && ['timeout', 'engine', 'provider'].includes(c.error.kind)) run.replaced[c.side]++;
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
  return changed;
}

const messages: Record<StopReason, string> = {
  interrupted: 'The server stopped before this run finished.',
  cancelled: 'Cancelled by the operator.',
  unavailable: 'Stopped after consecutive engine errors. Check the model server before retrying.',
  budget: 'Stopped at the spending limit. Raise EVAL_BUDGET_USD to continue.',
  daily:
    'Stopped at the daily spending limit for all experiments. Resume after 00:00 UTC, or raise EVAL_DAILY_BUDGET_USD.',
  settings:
    'The model or runtime settings changed while this experiment waited. Edit a copy instead.',
};
/** Marks every unfinished run as stopped and returns them. The caller checks that it is busy. */
export function applyStop(run: Experiment, reason: StopReason) {
  const kind = reason === 'settings' ? 'unavailable' : reason === 'daily' ? 'budget' : reason;
  const changed = run.cells.filter((c) => c.state === 'queued' || c.state === 'running');
  for (const c of changed) {
    c.state = reason === 'interrupted' && c.state === 'running' ? 'error' : 'cancelled';
    c.error = { kind, message: messages[reason] };
  }
  run.status = reason === 'cancelled' ? 'cancelled' : 'incomplete';
  run.endedAt = now();
  return changed;
}

/** What a list of experiments needs, kept next to the full record. */
export function columns(run: Experiment) {
  const { cells, ...header } = run;
  const done = (c: Cell) => c.state === 'complete' || c.state === 'error';
  let delta: number | null = null;
  if (run.status === 'complete') {
    const rows = pairRows(run);
    delta = rows.reduce((sum, row) => sum + row.delta!, 0) / rows.length;
  }
  return {
    header: JSON.stringify(header),
    finished: cells.filter(done).length,
    total: cells.length,
    delta,
  };
}
export interface ListRow {
  header: string;
  sample: boolean;
  finished: number;
  total: number;
  delta: number | null;
}
/** Builds list entries and remembers the parts that are slow to work out. */
export class Entries {
  // Completed experiments never change, so each comparison is computed once.
  private readonly summaries = new Map<string, Summary | null>();
  // Recomputed only when a run finishes or the experiment changes state.
  private readonly usage = new Map<string, { key: string; value: Telemetry | null }>();
  constructor(private readonly read: (id: string) => Promise<Experiment>) {}
  async from(row: ListRow): Promise<ListEntry> {
    const run = JSON.parse(row.header) as Omit<Experiment, 'cells'>;
    const { id, status } = run;
    const key = [status, row.finished, run.resumedAt?.length ?? 0].join();
    let used = this.usage.get(id);
    if (used?.key !== key) {
      used = { key, value: telemetry(await this.read(id)) };
      this.usage.set(id, used);
    }
    let result = status === 'complete' ? this.summaries.get(id) : null;
    if (result === undefined) {
      result = summarize(await this.read(id));
      this.summaries.set(id, result);
    }
    return {
      id,
      mode: run.mode,
      name: run.spec.name,
      createdAt: run.createdAt,
      status,
      tasks: run.spec.tasks.length,
      sample: row.sample,
      finished: row.finished,
      total: row.total,
      delta: row.delta,
      summary: result,
      telemetry: used.value,
    };
  }
}
