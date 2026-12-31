process.env.EVAL_LOG = 'off';
import 'reflect-metadata';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import request from 'supertest';
import { createApplication } from '../src/server/app.js';
import { Coordinator } from '../src/server/coordinator.js';
import { DatabaseError, isBusy, type Store } from '../src/server/store.js';
import type { Inference } from '../src/server/hermes.js';
import { onPostgres, testDatabase } from './database.js';
import { graded, smallRun, smallSpec, standIn, testSettings, until } from './stand-in.js';

const shared = { skip: onPostgres ? false : 'needs Postgres' };
const LEASE = 900;

/** Servers that share one database. Everything is stopped when the test ends. */
async function servers(t: TestContext) {
  const database = await testDatabase();
  const stops: (() => Promise<void>)[] = [];
  t.after(async () => {
    for (const stop of stops.reverse()) await stop();
    await database.remove();
  });
  return {
    database,
    async store(leaseMs = LEASE) {
      const store = await database.open([], leaseMs);
      stops.push(() => store.close());
      return store;
    },
    async start(runner: Inference, env: NodeJS.ProcessEnv = {}, opened?: Store) {
      const store = opened ?? (await database.open([], LEASE));
      const server = new Coordinator(testSettings(env), store, runner);
      stops.push(() => server.onApplicationShutdown());
      return server;
    },
  };
}
const add = (store: Store, name: string) => store.insert(smallRun(name), randomUUID(), name);
const live = (name: string) => ({ mode: 'live', spec: smallSpec(name) });

test('EVAL_WORKERS runs experiments side by side, but never two runs of one experiment', async (t) => {
  const { start } = await servers(t);
  const now = new Map<string, number>();
  const order = new Map<string, string[]>();
  let peak = 0;
  const base = standIn({ ms: 15 });
  const server = await start(
    {
      async execute(agent, prompt, runtime, signal) {
        const name = agent.name.slice(0, -2);
        now.set(name, (now.get(name) ?? 0) + 1);
        assert.equal(now.get(name), 1);
        peak = Math.max(peak, [...now.values()].filter(Boolean).length);
        order.set(name, [...(order.get(name) ?? []), agent.name.slice(-1)]);
        try {
          return await base.execute(agent, prompt, runtime, signal);
        } finally {
          now.set(name, 0);
        }
      },
    },
    { EVAL_WORKERS: '2' },
  );
  const names = ['One', 'Two', 'Three', 'Four'];
  const ids = [];
  for (const name of names) ids.push((await server.start(live(name), randomUUID())).id);
  for (const id of ids)
    assert.equal(
      (
        await until(
          () => server.get(id),
          (run) => !isBusy(run),
        )
      ).status,
      'complete',
    );
  assert.equal(peak, 2);
  for (const name of names) assert.equal(order.get(name)!.join(''), 'ABBAAB');
  for (const bad of ['0', '9', 'x', '1.5'])
    assert.throws(() => testSettings({ EVAL_WORKERS: bad }));
});

test('two servers claiming from one queue never get the same experiment', shared, async (t) => {
  const { store } = await servers(t);
  const pair = [await store(), await store()];
  const ids: string[] = [];
  for (let i = 0; i < 10; i++) ids.push((await add(pair[i % 2]!, `Run ${i}`)).id);
  await assert.rejects(add(pair[0]!, 'One too many'), /queue is full/);
  const claims = await Promise.all(Array.from({ length: 24 }, (_, i) => pair[i % 2]!.claim()));
  const taken = claims.filter((claim) => claim !== null);
  assert.equal(taken.length, 10);
  assert.deepEqual(taken.map((claim) => claim.id).sort(), [...ids].sort());
  assert.equal(new Set(taken.map((claim) => claim.lease)).size, 10);
  assert.equal(await pair[1]!.waiting(), 0);
});

test('two servers share the work, and every run happens exactly once', shared, async (t) => {
  const { start } = await servers(t);
  const calls: string[] = [];
  const by = [0, 0];
  const runner = (server: number) =>
    standIn({
      ms: 10,
      seen({ agent, prompt }) {
        calls.push(agent + prompt);
        by[server]!++;
      },
    });
  const pair = [await start(runner(0)), await start(runner(1))];
  const ids = await Promise.all(
    Array.from({ length: 8 }, async (_, i) => {
      const run = await pair[i % 2]!.start(live(`Run ${i}`), randomUUID());
      return run.id;
    }),
  );
  for (const id of ids) {
    const run = await until(
      () => pair[0]!.get(id),
      (value) => !isBusy(value),
    );
    assert.equal(run.status, 'complete');
  }
  assert.equal(calls.length, 8 * 6);
  assert.equal(new Set(calls).size, 8 * 6);
  assert.ok(by[0]! > 0 && by[1]! > 0, `work was split ${by.join(' and ')}`);
});

test(
  'after SIGKILL graded answers stay, the rest can be resumed, and the queue goes on',
  shared,
  async (t) => {
    const { database, store, start } = await servers(t);
    const watcher = await store();
    const { id } = await add(watcher, 'Killed');
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(new URL('./worker.js', import.meta.url)),
        database.databaseUrl!,
        String(LEASE),
      ],
      { stdio: 'inherit' },
    );
    t.after(() => child.kill('SIGKILL'));
    const next = await add(watcher, 'Waiting');
    await until(
      () => watcher.read(id),
      (run) => graded(run).length >= 2,
    );
    const exit = once(child, 'exit');
    child.kill('SIGKILL');
    assert.equal((await exit)[1], 'SIGKILL');
    const before = await watcher.read(id);
    assert.equal(before.status, 'running');

    const calls: string[] = [];
    const server = await start(
      standIn({ seen: ({ agent, prompt }) => calls.push(agent + prompt) }),
    );
    const stopped = await until(
      () => server.get(id),
      (run) => !isBusy(run),
    );
    assert.equal(stopped.status, 'incomplete');
    assert.deepEqual(graded(stopped), graded(before));
    assert.ok(stopped.cells.some((c) => c.error?.kind === 'interrupted'));
    // The waiting one was never started, so another server simply takes it.
    const other = await until(
      () => server.get(next.id),
      (run) => !isBusy(run),
    );
    assert.equal(other.status, 'complete');
    assert.ok(calls.every((call) => call.startsWith('Waiting')));

    await server.resume(id);
    const finished = await until(
      () => server.get(id),
      (run) => !isBusy(run),
    );
    assert.equal(finished.status, 'complete');
    const kept = graded(before);
    assert.deepEqual(finished.cells.slice(0, kept.length), kept);
    assert.equal(calls.length, 6 + 6 - kept.length);
    assert.equal(new Set(finished.cells.map((c) => c.trace!.session)).size, 6);
  },
);

test('a server that lost its lease cannot write, stop or renew', shared, async (t) => {
  const { database, store } = await servers(t);
  const [slow, other] = [await store(60000), await store(60000)];
  const { id, cells } = await add(slow, 'Slow');
  const claim = (await slow.claim())!;
  const running = { ...cells[0]!, state: 'running' as const, startedAt: new Date().toISOString() };
  const answered = {
    ...running,
    state: 'complete' as const,
    answer: 'late',
    score: { pass: true, checks: [] },
  };
  assert.ok(await slow.transition(claim, running));
  assert.deepEqual(await other.expire(), []);
  assert.equal(await other.claim(), null);
  await database.sql("UPDATE experiments SET lease_until = now() - interval '1 second'");

  // Too late, even before another server has noticed.
  assert.equal(await slow.renew(claim), false);
  assert.equal(await slow.transition(claim, answered), false);
  assert.equal(await slow.stop(claim, 'unavailable'), false);
  assert.deepEqual(await other.expire(), [id]);
  const stopped = await other.read(id);
  assert.equal(stopped.status, 'incomplete');
  assert.equal(stopped.cells[0]!.error!.kind, 'interrupted');

  // Resumed and running on the other server, with the first one still trying.
  assert.ok(await other.resume(id, 0));
  assert.equal(await other.resume(id, 0), false);
  const second = (await other.claim())!;
  assert.equal(second.id, id);
  const again = { ...running, startedAt: new Date(Date.now() + 5).toISOString() };
  assert.ok(await other.transition(second, again));
  assert.equal(await slow.transition(claim, answered), false);
  assert.equal(await slow.stop(claim, 'interrupted'), false);
  assert.equal(await slow.renew(claim), false);
  const good = { ...again, state: 'complete' as const, answer: 'mine', score: answered.score };
  assert.ok(await other.transition(second, good));
  assert.equal(await slow.transition(claim, answered), false);
  assert.equal((await other.read(id)).cells[0]!.answer, 'mine');
  assert.equal((await other.read(id)).status, 'running');
});

test('a server that loses its lease stops the call it is paying for', shared, async (t) => {
  const { database, start } = await servers(t);
  let aborted = false;
  const base = standIn({ ms: null });
  const server = await start({
    async execute(agent, prompt, runtime, signal) {
      signal.addEventListener('abort', () => (aborted = true));
      return base.execute(agent, prompt, runtime, signal);
    },
  });
  const { id } = await server.start(live('Cut off'), randomUUID());
  await until(
    () => server.get(id),
    (run) => run.status === 'running',
  );
  await database.sql("UPDATE experiments SET lease_until = now() - interval '1 second'");
  const run = await until(
    () => server.get(id),
    (value) => !isBusy(value),
  );
  await until(async () => aborted, Boolean);
  assert.equal(run.status, 'incomplete');
  assert.equal(graded(run).length, 0);
  assert.deepEqual(await server.health(), { status: 'ok', running: false, waiting: 0 });
});

test(
  'an experiment claimed by a server that died before starting goes to the next one',
  shared,
  async (t) => {
    const { database, store } = await servers(t);
    const [dead, other] = [await store(60000), await store(60000)];
    const { id } = await add(dead, 'Never started');
    const claim = (await dead.claim())!;
    assert.equal(await other.claim(), null);
    await database.sql("UPDATE experiments SET lease_until = now() - interval '1 second'");
    assert.deepEqual(await other.expire(), []);
    assert.equal((await other.claim())!.id, id);
    assert.equal(
      await dead.transition(claim, { ...smallRun().cells[0]!, state: 'running' }),
      false,
    );
  },
);

test('cancel works from a server that is not running the experiment', shared, async (t) => {
  const { start } = await servers(t);
  let calls = 0;
  const one = await start(standIn({ ms: null, seen: () => calls++ }));
  const { id } = await one.start(live('Long'), randomUUID());
  await until(
    async () => calls,
    (n) => n === 1,
  );
  const two = await start(standIn({ ms: null }));
  const begin = performance.now();
  assert.equal((await two.cancel(id)).status, 'cancelled');
  await until(
    () => one.health(),
    (health) => !health.running,
  );
  assert.ok(performance.now() - begin < LEASE);
  const run = await one.get(id);
  assert.equal(run.status, 'cancelled');
  assert.ok(run.cells.every((c) => c.state === 'cancelled' && !c.score));
  assert.equal(calls, 1);
});

test(
  'waiting experiments survive a restart and start by themselves, stopped ones do not',
  shared,
  async (t) => {
    const { start } = await servers(t);
    let calls = 0;
    const first = await start(standIn({ ms: null, seen: () => calls++ }));
    const running = await first.start(live('Running'), randomUUID());
    const waiting = await first.start(live('In line'), randomUUID());
    await until(
      async () => calls,
      (n) => n === 1,
    );
    assert.equal((await first.health()).waiting, 1);
    await first.onApplicationShutdown();
    const names: string[] = [];
    const second = await start(standIn({ seen: ({ agent }) => names.push(agent) }));
    assert.equal(
      (
        await until(
          () => second.get(waiting.id),
          (run) => !isBusy(run),
        )
      ).status,
      'complete',
    );
    assert.equal((await second.get(running.id)).status, 'incomplete');
    assert.ok(names.every((name) => name.startsWith('In line')));
    assert.equal(names.length, 6);
  },
);

test('one request key sent to two servers at once starts one experiment', shared, async (t) => {
  const { start } = await servers(t);
  let calls = 0;
  const pair = [
    await start(standIn({ seen: () => calls++ })),
    await start(standIn({ seen: () => calls++ })),
  ];
  const apps = await Promise.all(pair.map((server) => createApplication(server, 4321)));
  const headers = { Host: '127.0.0.1:4321', Origin: 'http://127.0.0.1:4321' };
  const key = randomUUID();
  const post = (i: number, body: object) =>
    request(apps[i % 2]!.getHttpServer())
      .post('/api/experiments')
      .set(headers)
      .set('Idempotency-Key', key)
      .send(body);
  const replies = await Promise.all(Array.from({ length: 6 }, (_, i) => post(i, live('Same'))));
  assert.deepEqual(new Set(replies.map((r) => r.status)), new Set([202]));
  assert.equal(new Set(replies.map((r) => r.body.id)).size, 1);
  await until(
    () => pair[0]!.get(replies[0]!.body.id),
    (run) => !isBusy(run),
  );
  assert.equal(calls, 6);
  assert.equal((await pair[1]!.library()).experiments.length, 1);
  assert.equal((await post(1, live('Different'))).status, 409);
});

test('a double resume on two servers repeats each missing run once', shared, async (t) => {
  const { start } = await servers(t);
  let calls = 0;
  const seen = () => void calls++;
  const pair = [await start(standIn({ ms: 40, seen })), await start(standIn({ ms: 40, seen }))];
  const { id } = await pair[0]!.start(live('Twice'), randomUUID());
  await until(
    () => pair[0]!.get(id),
    (run) => graded(run).length === 2,
  );
  await pair[1]!.cancel(id);
  await wait(LEASE / 5);
  const [before, kept] = [calls, graded(await pair[0]!.get(id)).length];
  await Promise.all(pair.map((server) => server.resume(id)));
  const run = await until(
    () => pair[0]!.get(id),
    (value) => !isBusy(value),
  );
  assert.equal(run.status, 'complete');
  assert.equal(run.resumedAt!.length, 1);
  assert.equal(calls - before, 6 - kept);
});

test('a waiting experiment does not start on other model settings', shared, async (t) => {
  const { start } = await servers(t);
  const first = await start(standIn({ ms: null }));
  await first.start(live('Running'), randomUUID());
  const { id } = await first.start(live('In line'), randomUUID());
  await first.onApplicationShutdown();
  let calls = 0;
  const second = await start(standIn({ seen: () => calls++ }), { EVAL_MAX_TOKENS: '4096' });
  const run = await until(
    () => second.get(id),
    (value) => !isBusy(value),
  );
  assert.equal(run.status, 'incomplete');
  assert.match(run.cells[0]!.error!.message, /settings changed/);
  assert.equal(calls, 0);
});

test('a short database problem does not lose an answer or repeat a call', async (t) => {
  const { database, start } = await servers(t);
  const store = await database.open([], 5000);
  const save = store.transition.bind(store);
  let finished = 0;
  store.transition = async (claim, cell) => {
    if (cell.state !== 'complete') return save(claim, cell);
    finished++;
    // First the write itself fails. Later it succeeds, but the reply is lost.
    if (finished === 1) throw new DatabaseError('test');
    if (finished === 4) {
      await save(claim, cell);
      throw new DatabaseError('test');
    }
    return save(claim, cell);
  };
  let calls = 0;
  const server = await start(standIn({ seen: () => calls++ }), {}, store);
  const { id } = await server.start(live('Shaky'), randomUUID());
  const run = await until(
    () => server.get(id),
    (value) => !isBusy(value),
  );
  assert.equal(run.status, 'complete');
  assert.equal(calls, 6);
  assert.equal(finished, 8);
});
