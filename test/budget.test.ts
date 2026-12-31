process.env.EVAL_LOG = 'off';
import 'reflect-metadata';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Coordinator } from '../src/server/coordinator.js';
import { Settings } from '../src/server/settings.js';
import { DailyLimitReached, isBusy, openStore } from '../src/server/store.js';
import type { Inference } from '../src/server/hermes.js';
import { onPostgres, testDatabase } from './database.js';
import { graded, priced, smallRun, smallSpec, standIn, testSettings, until } from './stand-in.js';

const limits = (daily: string, more: NodeJS.ProcessEnv = {}) => ({
  ...priced,
  EVAL_BUDGET_USD: '0',
  EVAL_DAILY_BUDGET_USD: daily,
  ...more,
});
const live = (name: string) => ({ mode: 'live', spec: smallSpec(name, 3, priced) });

async function harness(t: TestContext) {
  const database = await testDatabase();
  const running: Coordinator[] = [];
  t.after(async () => {
    for (const server of running) await server.onApplicationShutdown();
    await database.remove();
  });
  return {
    database,
    async start(runner: Inference, env: NodeJS.ProcessEnv) {
      const settings = testSettings(env);
      const server = new Coordinator(settings, await database.open([], 900), runner);
      running.push(server);
      return Object.assign(server, {
        raise: (usd: number) => Object.assign(settings, { dailyBudgetUsd: usd }),
      });
    },
    ended: (server: Coordinator, id: string) =>
      until(
        () => server.get(id),
        (run) => !isBusy(run),
      ),
    async charged(experiment?: string) {
      const rows = await database.sql(
        'SELECT coalesce(sum(usd), 0) AS usd FROM charges' +
          (experiment ? ` WHERE experiment='${experiment}'` : ''),
      );
      return Number(rows[0]!.usd);
    },
  };
}

test('two experiments running together cannot pass the daily limit', async (t) => {
  const { start, ended, charged } = await harness(t);
  let calls = 0;
  const runner = standIn({ ms: 15, usd: 1, seen: () => calls++ });
  // Two servers on Postgres, two workers in one process on SQLite. Each run costs one dollar.
  const one = await start(runner, limits('7', { EVAL_WORKERS: onPostgres ? '1' : '2' }));
  const two = onPostgres ? await start(runner, limits('7')) : one;
  const ids = [
    (await one.start(live('One'), randomUUID())).id,
    (await two.start(live('Two'), randomUUID())).id,
  ];
  const runs = [await ended(one, ids[0]!), await ended(two, ids[1]!)];
  assert.equal(calls, 7);
  assert.equal(await charged(), 7);
  assert.equal(graded(runs[0]!).length + graded(runs[1]!).length, 7);
  assert.ok(runs.every((run) => graded(run).length > 0));
  const held = runs.filter((run) => run.status === 'incomplete');
  assert.ok(held.length > 0);
  for (const run of held) {
    assert.equal(run.cells.at(-1)!.error!.kind, 'budget');
    assert.match(run.cells.at(-1)!.error!.message, /daily spending limit/);
  }
});

test('runs that start at the same moment cannot share the last of the money', async (t) => {
  const { database } = await harness(t);
  const stores = [await database.open()];
  if (onPostgres) stores.push(await database.open());
  try {
    const run = () => ({ ...smallRun(), id: randomUUID() });
    for (let i = 0; i < 8; i++) await stores[0]!.insert(run(), randomUUID(), 'hash');
    const claims = [];
    for (let i = 0; i < 8; i++) claims.push((await stores[i % stores.length]!.claim())!);
    const startedAt = new Date().toISOString();
    const cell = { ...smallRun().cells[0]!, state: 'running' as const, startedAt };
    const results = await Promise.allSettled(
      claims.map((claim, i) =>
        stores[i % stores.length]!.transition(claim, cell, { usd: 1, dailyUsd: 3 }),
      ),
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
    for (const r of results)
      if (r.status === 'rejected') assert.ok(r.reason instanceof DailyLimitReached);
    assert.equal(await stores[0]!.spentToday(), 3);
  } finally {
    for (const store of stores) await store.close();
  }
});

test('a used-up day refuses new work clearly, and a new day or a higher limit allows it', async (t) => {
  const { database, start, ended } = await harness(t);
  let calls = 0;
  const server = await start(standIn({ usd: 1, seen: () => calls++ }), limits('4'));
  const { id } = await server.start(live('First'), randomUUID());
  const run = await ended(server, id);
  assert.equal(run.status, 'incomplete');
  assert.equal(calls, 4);
  const refused = { status: 429, message: /Today's spending limit of \$4\.00 .* 00:00 UTC/ };
  await assert.rejects(server.start(live('Second'), randomUUID()), refused);
  await assert.rejects(server.resume(id), refused);
  assert.equal((await server.library()).experiments.length, 1);
  assert.equal(calls, 4);

  server.raise(5);
  await server.resume(id);
  assert.equal(graded(await ended(server, id)).length, 5);
  await assert.rejects(server.resume(id), { status: 429 });
  // Yesterday's fees do not count today.
  await database.sql("UPDATE charges SET day='2001-01-01'");
  await server.resume(id);
  assert.equal((await ended(server, id)).status, 'complete');
  assert.equal(calls, 6);
});

test('the daily total matches what each experiment reports, with failures, cancels and repeats', async (t) => {
  const { start, ended, charged } = await harness(t);
  const good = standIn({ usd: 0.5 });
  let calls = 0;
  let mode: 'fail' | 'hang' | 'work' = 'fail';
  const server = await start(
    {
      async execute(...args) {
        calls++;
        if (mode === 'fail' && calls > 2) throw Error('Broken');
        return (mode === 'hang' ? standIn({ ms: null }) : good).execute(...args);
      },
    },
    limits('100'),
  );
  const { id } = await server.start(live('Costs'), randomUUID());
  const same = async () => {
    const entry = (await server.library()).experiments.find((e) => e.id === id)!;
    const total = await charged(id);
    assert.ok(Math.abs(total - entry.telemetry!.fee!) < 1e-9, `${total} ${entry.telemetry!.fee}`);
    return total;
  };
  await ended(server, id);
  const failed = await same();
  assert.ok(failed > 1);
  mode = 'hang';
  const before = calls;
  await server.resume(id);
  await until(
    async () => calls,
    (n) => n > before,
  );
  // Money is set aside while a run is going.
  assert.ok((await charged(id)) > failed);
  await server.cancel(id);
  const cancelled = await same();
  assert.ok(cancelled > failed);
  mode = 'work';
  await server.resume(id);
  assert.equal((await ended(server, id)).status, 'complete');
  assert.ok((await same()) > cancelled);
});

test('a model without a price is never held back', async (t) => {
  const { start, ended } = await harness(t);
  const server = await start(standIn(), { EVAL_DAILY_BUDGET_USD: '0.01' });
  const { id } = await server.start({ mode: 'live', spec: smallSpec() }, randomUUID());
  assert.equal((await ended(server, id)).status, 'complete');
});

test('the daily limit is off on a laptop and on for a shared server', () => {
  const proxy = {
    EVAL_PUBLIC_URL: 'https://evals.example.test',
    EVAL_PROXY_SECRET: 'test-only-'.repeat(4),
  };
  const daily = (env: NodeJS.ProcessEnv) => new Settings(env).dailyBudgetUsd;
  assert.equal(daily({}), null);
  assert.equal(daily(proxy), 25);
  assert.equal(daily({ DATABASE_URL: 'postgres://127.0.0.1/evals' }), 25);
  assert.equal(daily({ ...proxy, EVAL_DAILY_BUDGET_USD: ' ' }), 25);
  assert.equal(daily({ ...proxy, EVAL_DAILY_BUDGET_USD: '0' }), null);
  assert.equal(daily({ EVAL_DAILY_BUDGET_USD: '3.5' }), 3.5);
  assert.throws(() => daily({ EVAL_DAILY_BUDGET_USD: '-1' }));
});

test('a data folder from the previous version is upgraded with its results', async () => {
  const data = mkdtempSync(join(tmpdir(), 'agent-v1-'));
  try {
    const run = { ...smallRun('Old'), status: 'incomplete' as const };
    const { cells, ...header } = run;
    const db = new DatabaseSync(join(data, 'runs.sqlite'));
    // The tables exactly as version 1 created them.
    db.exec(`PRAGMA user_version=1; PRAGMA journal_mode=WAL;
    CREATE TABLE experiments(
     id TEXT PRIMARY KEY, request_key TEXT UNIQUE, request_hash TEXT NOT NULL,
     header TEXT NOT NULL, sample INTEGER NOT NULL, finished INTEGER NOT NULL,
     total INTEGER NOT NULL, delta REAL
    ) STRICT;
    CREATE TABLE cells(
     experiment TEXT NOT NULL REFERENCES experiments(id), ordinal INTEGER NOT NULL,
     body TEXT NOT NULL,PRIMARY KEY (experiment,ordinal)
    ) STRICT;`);
    db.prepare('INSERT INTO experiments VALUES(?,?,?,?,?,?,?,?)').run(
      run.id,
      'old-key',
      'old-hash',
      JSON.stringify(header),
      0,
      0,
      cells.length,
      null,
    );
    for (const c of cells)
      db.prepare('INSERT INTO cells VALUES(?,?,?)').run(run.id, c.ordinal, JSON.stringify(c));
    db.close();
    const store = await openStore({ data, databaseUrl: null });
    assert.deepEqual(await store.findRequest('old-key', 'old-hash'), run);
    assert.equal(await store.spentToday(), 0);
    await store.close();
  } finally {
    rmSync(data, { recursive: true, force: true });
  }
});
