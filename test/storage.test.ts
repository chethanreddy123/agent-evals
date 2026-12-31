process.env.EVAL_LOG = 'off';
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { digest, newExperiment } from '../src/server/protocol.js';
import { Settings, readSpec } from '../src/server/settings.js';
import { openStore, recordedEvidence } from '../src/server/store.js';
import type { Experiment } from '../src/shared/contract.js';
import type { PostgresStore } from '../src/server/postgres.js';
import { onPostgres, testDatabase } from './database.js';

const experiment = () =>
  newExperiment(readSpec('sample/appointments.json'), new Settings({}).runtime);

test('recorded evidence is imported once, read-only, and a changed copy stops the server', async () => {
  const database = await testDatabase();
  const paths = recordedEvidence();
  try {
    let store = await database.open(paths);
    const first = await store.list();
    assert.equal(first.length, 8);
    assert.ok(first.every((entry) => entry.sample && entry.summary && entry.telemetry));
    for (const path of paths) {
      const { run, sha256 } = JSON.parse(readFileSync(path, 'utf8')) as {
        run: Experiment;
        sha256: string;
      };
      assert.equal(digest(await store.read(run.id)), sha256);
    }
    await store.close();
    store = await database.open(paths);
    assert.deepEqual(await store.list(), first);
    await store.close();
    await database.sql(`UPDATE cells SET body = replace(body, '"pass":true', '"pass":false')`);
    await assert.rejects(database.open(paths), /Stored sample differs/);
  } finally {
    await database.remove();
  }
});

test('one request key creates one experiment, even when sent twice at the same moment', async () => {
  const database = await testDatabase();
  const store = await database.open();
  try {
    const saved = await Promise.all(
      Array.from({ length: 6 }, () => store.insert(experiment(), 'key', 'hash')),
    );
    assert.equal(new Set(saved.map((run) => run.id)).size, 1);
    assert.equal((await store.list()).length, 1);
    await assert.rejects(store.insert(experiment(), 'key', 'other'), /different experiment/);
  } finally {
    await store.close();
    await database.remove();
  }
});

test('text a model may return is stored without change', async () => {
  const database = await testDatabase();
  const store = await database.open();
  try {
    const run = await store.insert(experiment(), 'key', 'hash');
    const claim = (await store.claim())!;
    const cell = { ...run.cells[0]!, state: 'running' as const };
    assert.ok(await store.transition(claim, cell));
    const answer = 'nul \u0000 · half \ud83d · quote \' " \\ {}';
    const done = {
      ...cell,
      state: 'complete' as const,
      answer,
      score: { pass: false, checks: [] },
    };
    assert.ok(await store.transition(claim, done));
    // Sending the same finished run again is harmless. A different one is refused.
    assert.ok(await store.transition(claim, done));
    await assert.rejects(store.transition(claim, { ...done, answer: 'other' }), /Invalid run/);
    assert.equal((await store.read(run.id)).cells[0]!.answer, answer);
  } finally {
    await store.close();
    await database.remove();
  }
});

test('the database address never appears in an error or in printed settings', async () => {
  const password = 'p4ss-word';
  for (const bad of [`postgres://u:${password}@[bad/db`, `mysql://u:${password}@host/db`, password])
    assert.throws(
      () => new Settings({ DATABASE_URL: bad }),
      (e) => !inspect(e).includes(password) && /DATABASE_URL must look like/.test(String(e)),
    );
  const settings = new Settings({
    DATABASE_URL: `postgres://someone:${password}@127.0.0.1:1/evals`,
  });
  assert.ok(!(inspect(settings) + JSON.stringify(settings)).includes(password));
  await assert.rejects(openStore(settings), (e) => {
    assert.match(String(e), /database is not available/);
    return !/p4ss|someone|127\.0\.0\.1/.test(inspect(e, { depth: 5 }));
  });
  assert.equal(new Settings({ DATABASE_URL: ' ' }).databaseUrl, null);
});

test(
  'a connection lost inside a transaction fails that request, not the server',
  { skip: onPostgres ? false : 'needs Postgres' },
  async () => {
    const database = await testDatabase();
    const store = (await database.open()) as PostgresStore;
    try {
      const run = await store.insert(experiment(), 'key', 'hash');
      await assert.rejects(
        store['transaction'](async (client) => {
          const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
          await database.sql(`SELECT pg_terminate_backend(${rows[0]!.pid})`);
          // Nothing is being asked while the connection drops, so only an event reports it.
          await wait(100);
          await client.query('SELECT 1');
        }),
      );
      assert.equal((await store.read(run.id)).id, run.id);
    } finally {
      await store.close();
      await database.remove();
    }
  },
);

test('SQLite stays the default', () => {
  assert.equal(new Settings({}).databaseUrl, null);
  assert.equal(onPostgres, Boolean(process.env.TEST_DATABASE_URL));
});
