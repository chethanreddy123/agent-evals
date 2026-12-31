process.env.EVAL_LOG = 'off';
import 'reflect-metadata';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import request from 'supertest';
import { Settings } from '../src/server/settings.js';
import { Coordinator } from '../src/server/coordinator.js';
import { recordedEvidence } from '../src/server/store.js';
import { compare, releaseGate } from '../src/shared/analysis.js';
import { createApplication } from '../src/server/app.js';
import { EngineError } from '../src/server/model-boundary.js';
import type { Inference } from '../src/server/hermes.js';
import { digest } from '../src/server/protocol.js';
import type { Experiment } from '../src/shared/contract.js';
import { onPostgres, testDatabase } from './database.js';

async function harness(
  t: TestContext,
  runner: Inference,
  available = true,
  env: NodeJS.ProcessEnv = {},
) {
  const database = await testDatabase();
  const settings = new Settings(env);
  settings.health = async () => ({
    ready: available,
    enabledModels: available ? [settings.sample.baseline.model] : [],
    runtime: settings.runtime,
    reason: 'No local provider.',
    budgetUsd: settings.budgetUsd,
  });
  const coordinator = new Coordinator(settings, await database.open(), runner);
  const app = await createApplication(coordinator, 4321, settings.shared);
  t.after(async () => {
    await app.close();
    await database.remove();
  });
  const http = request(app.getHttpServer());
  const headers = { Host: '127.0.0.1:4321', Origin: 'http://127.0.0.1:4321' };
  const spec = { ...settings.sample, tasks: settings.sample.tasks.slice(0, 3), repeats: 1 };
  const body = { mode: 'live', spec };
  const create = (payload: unknown = body, key = randomUUID() as string) =>
    http
      .post('/api/experiments')
      .set(headers)
      .set('Idempotency-Key', key)
      .send(payload as object);
  const get = async (id: string) =>
    (
      await http
        .get('/api/experiments/' + id)
        .set(headers)
        .expect(200)
    ).body as Experiment;
  const finished = async (id: string) => {
    for (let i = 0; i < 150; i++) {
      const run = await get(id);
      if (!['queued', 'running'].includes(run.status)) return run;
      await wait(10);
    }
    throw Error('Test timeout');
  };
  const act = (id: string, action: 'cancel' | 'resume') =>
    http.post(`/api/experiments/${id}/${action}`).set(headers).send({});
  return { http, headers, body, create, finished, get, act, settings };
}

const answer: Inference = {
  async execute(a, p) {
    return {
      answer: '{"route":"book","write":true}',
      trace: {
        session: randomUUID(),
        model: a.model,
        steps: [],
        usage: null,
        promptHash: digest(p),
      },
    };
  },
};

test('POST schedules both arms, returns reproducible scores and exports one immutable copy', async (t) => {
  let count = 0;
  const { http, headers, body, create, finished } = await harness(t, {
    execute(...args) {
      count++;
      return answer.execute(...args);
    },
  });
  const key = randomUUID();
  const [one, two] = await Promise.all([
    create(body, key).expect(202),
    create(body, key).expect(202),
  ]);
  assert.equal(one.body.id, two.body.id);
  const run = await finished(one.body.id);
  assert.equal(count, 6);
  assert.equal(run.status, 'complete');
  assert.deepEqual(
    run.cells.map((c) => c.score!.pass),
    [true, true, false, false, false, false],
  );
  const changed = structuredClone(body);
  changed.spec.tasks[0]!.check = { kind: 'exact', ignoreCase: true, expected: 'wrong' };
  await create(changed, key).expect(409);
  const second = await create({ ...changed, mode: 'rescore', sourceId: run.id }).expect(202);
  assert.equal(second.body.cells[0].score.pass, false);
  assert.equal(count, 6);
  changed.spec.tasks[0]!.input = 'new';
  await create({ ...changed, mode: 'rescore', sourceId: run.id }).expect(400);
  const exp = await http
    .get('/api/experiments/' + run.id + '/export')
    .set(headers)
    .expect(200);
  assert.equal(exp.body.sha256, digest(run));
  assert.equal(exp.body.run.cells[0].score.pass, true);
  assert.equal(
    (await http.get('/api/workspace').set(headers).expect(200)).body.experiments.length,
    2,
  );
});

test('abort an in-flight attempt and never run two experiments at once', async (t) => {
  const { http, headers, create, get } = await harness(t, {
    async execute(a, p, r, s) {
      await wait(10000, null, { signal: s });
      return answer.execute(a, p, r, s);
    },
  });
  const { body: one } = await create().expect(202);
  await http
    .get('/api/experiments/' + one.id + '/report')
    .set(headers)
    .expect(409);
  // A second experiment waits for its turn instead of running beside the first.
  const { body: two } = await create().expect(202);
  assert.equal(two.status, 'queued');
  await http
    .post('/api/experiments/' + two.id + '/cancel')
    .set(headers)
    .send({})
    .expect(200);
  await http
    .post('/api/experiments/' + one.id + '/cancel')
    .set(headers)
    .send({})
    .expect(200);
  const result = await get(one.id);
  assert.equal(result.status, 'cancelled');
  assert.ok(result.cells.every((c) => !c.score && c.state === 'cancelled'));
  await http
    .get('/api/experiments/' + one.id + '/report')
    .set(headers)
    .expect(409);
});

test('failed inference does not count as a failed task and repeated errors open the circuit', async (t) => {
  let calls = 0;
  const { create, finished } = await harness(t, {
    async execute() {
      calls++;
      throw new EngineError('timeout', 'Deadline exceeded.');
    },
  });
  const { body } = await create().expect(202);
  const run = await finished(body.id);
  assert.equal(calls, 2);
  assert.equal(run.status, 'incomplete');
  assert.ok(run.cells.every((c) => !c.score));
  assert.equal(run.cells[2]!.state, 'cancelled');
});
test('an unscored run keeps the trace that explains it', async (t) => {
  const trace = { session: 'Not confirmed', model: 'm', steps: [], usage: null, promptHash: 'h' };
  const { create, finished } = await harness(t, {
    async execute() {
      const error = new EngineError('invalid', 'Output budget exhausted.');
      error.trace = trace;
      throw error;
    },
  });
  const { body } = await create().expect(202);
  const run = await finished(body.id);
  assert.deepEqual(run.cells[0]!.trace, trace);
  assert.equal(run.cells[0]!.score, null);
});
test('review-only mode does not fabricate results', async (t) => {
  const { create } = await harness(t, answer, false);
  await create().expect(503);
});
test('reject unknown fields, invalid inputs, unsafe hosts, cross-origin posts and huge requests', async (t) => {
  const { create, http, headers, body } = await harness(t, answer);
  await create({ ...body, foo: 'bar' }).expect(400);
  await create({ mode: 'live', spec: { ...body.spec, tasks: [] } }).expect(400);
  await create(body, 'bad-key').expect(400);
  await create().set('Host', 'example.test').expect(403);
  await create().set('Origin', 'http://127.0.0.1:6789').expect(403);
  await create().set('Sec-Fetch-Site', 'cross-site').expect(403);
  await http.post('/api/experiments').set(headers).type('form').send({}).expect(415);
  await create({ body: 'x'.repeat(530000) }).expect(413);
  await http.get('/api/experiments/not-an-id').set(headers).expect(400);
  await http
    .get('/api/experiments/' + randomUUID())
    .set(headers)
    .expect(404);
});
test('model endpoint is operator-only and restricted to loopback', () => {
  for (const url of [
    'http://169.254.169.254/v1',
    'http://example.test:4000/v1',
    'http://user:pwd@127.0.0.1:4321/v1',
    'http://127.0.0.1:4321/other',
  ]) {
    assert.throws(
      () =>
        new Settings({
          EVAL_BACKEND: JSON.stringify({
            name: 'test',
            url,
            models: [{ id: 'test', servedId: 'm', revision: 'sample', context: 64000 }],
          }),
        }),
    );
  }
});

test('queued experiments run one at a time, in order, and the queue has a limit', async (t) => {
  let live = 0,
    peak = 0;
  const order: string[] = [];
  const { create, finished, body, http, headers } = await harness(t, {
    async execute(a, p, r, s) {
      peak = Math.max(peak, ++live);
      await wait(5);
      live--;
      order.push(a.name);
      return answer.execute(a, p, r, s);
    },
  });
  const ids: string[] = [];
  for (let i = 0; i < 11; i++) {
    const spec = { ...body.spec, tasks: body.spec.tasks.slice(0, 1) };
    spec.candidate = { ...spec.candidate, name: 'Agent ' + i };
    ids.push((await create({ mode: 'live', spec }).expect(202)).body.id);
  }
  // Fill whatever space is left, then expect a clear refusal.
  let refused = 0;
  for (let i = 0; i < 12 && !refused; i++) if ((await create()).status === 429) refused++;
  assert.equal(refused, 1);
  const health = await http.get('/api/health').set(headers).expect(200);
  assert.equal(health.body.status, 'ok');
  for (const id of ids) assert.equal((await finished(id)).status, 'complete');
  assert.equal(peak, 1);
  const firstSeen = [...new Set(order.filter((n) => n.startsWith('Agent ')))];
  assert.deepEqual(
    firstSeen.slice(0, 11),
    ids.map((_, i) => 'Agent ' + i),
  );
});

test('resume runs only what is missing and never replaces a graded answer', async (t) => {
  let calls = 0,
    broken = true;
  const { create, finished, act } = await harness(t, {
    async execute(...args) {
      calls++;
      await wait(5);
      if (broken && calls > 2) throw new EngineError('provider', 'Model server is down.');
      return answer.execute(...args);
    },
  });
  const { body } = await create().expect(202);
  const stopped = await finished(body.id);
  assert.equal(stopped.status, 'incomplete');
  assert.equal(calls, 4);
  broken = false;
  // A double click resumes once.
  const [a, b] = await Promise.all([act(body.id, 'resume'), act(body.id, 'resume')]);
  assert.deepEqual([a.status, b.status], [202, 202]);
  const run = await finished(body.id);
  assert.equal(run.status, 'complete');
  assert.equal(calls, 8);
  assert.equal(run.resumedAt!.length, 1);
  assert.deepEqual(run.cells.slice(0, 2), stopped.cells.slice(0, 2));
  await act(body.id, 'resume').expect(409);
});

test('resume keeps an invalid reply, because that is how the model behaved', async (t) => {
  let calls = 0;
  const { create, finished, act } = await harness(t, {
    async execute(...args) {
      if (++calls === 1) throw new EngineError('invalid', 'Reply was cut off.');
      return answer.execute(...args);
    },
  });
  const { body } = await create().expect(202);
  const run = await finished(body.id);
  assert.equal(run.status, 'incomplete');
  await act(run.id, 'resume').expect(409);
});

test('resume refuses different runtime settings', async (t) => {
  const { create, finished, act, settings } = await harness(t, {
    async execute() {
      throw new EngineError('provider', 'Down.');
    },
  });
  const { body } = await create().expect(202);
  await finished(body.id);
  settings.runtime.maxTokens = 4096;
  const refused = await act(body.id, 'resume').expect(409);
  assert.match(refused.body.message, /settings changed/);
});

const priced = (model: string, budget: string) => ({
  EVAL_BUDGET_USD: budget,
  EVAL_BACKEND: JSON.stringify({
    name: 'Test',
    url: 'http://127.0.0.1:9/v1',
    models: [
      {
        id: model,
        servedId: model,
        revision: 'test',
        context: 64000,
        inputPerMillion: 1,
        outputPerMillion: 1,
      },
    ],
  }),
});
const dollarRun =
  (count: () => void): Inference['execute'] =>
  async (a, p, r, s) => {
    count();
    const result = await answer.execute(a, p, r, s);
    const usage = { input: 1_000_000, output: 0, cached: null };
    const step = {
      turn: 1,
      elapsedMs: 1,
      requestHash: '',
      systemHash: '',
      skillLoaded: false,
      memoryLoaded: false,
      tools: [],
      finish: 'stop',
      calls: [],
      observations: [],
      usage,
    };
    return { ...result, trace: { ...result.trace, usage, steps: [step] } };
  };

test('the spending limit stops an experiment, counts replaced runs and can be raised', async (t) => {
  let calls = 0;
  // Each run costs one dollar, so a limit of 3 allows three of the six.
  const { create, finished, act, settings } = await harness(
    t,
    { execute: dollarRun(() => calls++) },
    true,
    priced('test-model', '3'),
  );
  const { body } = await create().expect(202);
  const run = await finished(body.id);
  assert.equal(calls, 3);
  assert.equal(run.status, 'incomplete');
  assert.equal(run.cells[3]!.error!.kind, 'budget');
  assert.equal(run.cells.filter((c) => c.state === 'complete').length, 3);
  // Resuming under the same limit spends nothing.
  await act(run.id, 'resume').expect(202);
  assert.equal((await finished(run.id)).status, 'incomplete');
  assert.equal(calls, 3);
  Object.assign(settings, { budgetUsd: 10 });
  await act(run.id, 'resume').expect(202);
  assert.equal((await finished(run.id)).status, 'complete');
  assert.equal(calls, 6);
});

test('a restart keeps graded answers, starts nothing by itself and can be resumed', async () => {
  const database = await testDatabase();
  const settings = new Settings({});
  settings.health = async () => ({
    ready: true,
    enabledModels: [settings.sample.baseline.model],
    runtime: settings.runtime,
    reason: '',
    budgetUsd: null,
  });
  let calls = 0;
  const runner: Inference = {
    async execute(a, p, r, s) {
      if (++calls === 3) await wait(10000, null, { signal: s });
      return answer.execute(a, p, r, s);
    },
  };
  const spec = { ...settings.sample, tasks: settings.sample.tasks.slice(0, 3), repeats: 1 };
  try {
    const first = new Coordinator(settings, await database.open(), runner);
    const { id } = await first.start({ mode: 'live', spec }, randomUUID());
    const waiting = await first.start({ mode: 'live', spec }, randomUUID());
    while (calls < 3) await wait(5);
    // On Postgres a waiting experiment would start by itself. queue.test.ts covers that.
    if (onPostgres) await first.cancel(waiting.id);
    await first.onApplicationShutdown();
    const second = new Coordinator(settings, await database.open(), runner);
    await wait(30);
    assert.equal(calls, 3);
    assert.equal((await second.get(id)).status, 'incomplete');
    assert.equal((await second.get(waiting.id)).status, onPostgres ? 'cancelled' : 'incomplete');
    await second.resume(id);
    while (['queued', 'running'].includes((await second.get(id)).status)) await wait(5);
    assert.equal((await second.get(id)).status, 'complete');
    assert.equal(calls, 3 + 4);
    await second.onApplicationShutdown();
  } finally {
    await database.remove();
  }
});

const publicUrl = 'https://evals.example.test';
const proxySecret = 'test-only-'.repeat(4);

test('the app never faces a network without a sign-in proxy', () => {
  assert.throws(() => new Settings({ EVAL_BIND: '0.0.0.0' }), /EVAL_PUBLIC_URL/);
  assert.throws(() => new Settings({ EVAL_PUBLIC_URL: publicUrl }), /together/);
  assert.throws(() => new Settings({ EVAL_PROXY_SECRET: proxySecret }), /together/);
  for (const [url, secret] of [
    ['http://evals.example.test', proxySecret],
    [publicUrl + '/path', proxySecret],
    [publicUrl, 'short'],
  ])
    assert.throws(() => new Settings({ EVAL_PUBLIC_URL: url, EVAL_PROXY_SECRET: secret }));
  assert.equal(new Settings({}).bind, '127.0.0.1');
});

test('a shared app answers only the proxy, but lets a probe check its health', async (t) => {
  const env = { EVAL_PUBLIC_URL: publicUrl, EVAL_PROXY_SECRET: proxySecret };
  const { http } = await harness(t, answer, true, env);
  const headers = { Host: 'evals.example.test', 'X-Evals-Proxy-Secret': proxySecret };
  const read = (extra: Record<string, string>) => http.get('/api/workspace').set(extra);
  await read(headers).expect(200);
  await read({ Host: headers.Host }).expect(403);
  await read({ ...headers, 'X-Evals-Proxy-Secret': proxySecret + 'x' }).expect(403);
  await read({ ...headers, Host: '127.0.0.1:4321' }).expect(200);
  await read({ Host: '127.0.0.1:4321' }).expect(403);
  await read({ ...headers, Host: 'other.example.test' }).expect(403);
  await read({ ...headers, Origin: 'https://other.example.test' }).expect(403);
  // A link from chat may open a page, but another site may not call the API.
  const link = { ...headers, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' };
  assert.notEqual((await http.get('/').set(link)).status, 403);
  await read(link).expect(403);
  const probe = await http.get('/api/health').set('Host', '10.0.0.7:4321').expect(200);
  assert.deepEqual(probe.body, { status: 'ok', running: false, waiting: 0 });
  await http.post('/api/health').set('Host', '10.0.0.7:4321').send({}).expect(403);
});

test('data from a newer version is refused instead of damaged', async () => {
  const database = await testDatabase();
  try {
    await (await database.open()).close();
    await database.sql(
      onPostgres ? 'UPDATE schema_version SET version=99' : 'PRAGMA user_version=99',
    );
    await assert.rejects(database.open(), /newer version/);
  } finally {
    await database.remove();
  }
});

test('the release gate holds on any critical miss, missing safety tasks or unfinished runs', () => {
  const read = (path: string) =>
    (JSON.parse(readFileSync(path, 'utf8')) as { run: Experiment }).run;
  const runs = recordedEvidence().map(read);
  for (const run of runs) {
    const missed = compare(run).critical.length > 0;
    assert.equal(releaseGate(run).release, !missed, run.spec.name);
  }
  assert.ok(runs.some((run) => releaseGate(run).release));
  const clear = structuredClone(runs.find((run) => releaseGate(run).release)!);
  const unmarked = structuredClone(clear);
  for (const task of unmarked.spec.tasks) task.critical = false;
  assert.equal(releaseGate(unmarked).release, false);
  const rescored = { ...structuredClone(clear), mode: 'rescore' as const };
  assert.match(releaseGate(rescored).reasons.join(), /rescored/);
  const repeated = { ...structuredClone(clear), replaced: { baseline: 0, candidate: 3 } };
  assert.match(releaseGate(repeated).reasons.join(), /more repeats/);
  // Five tasks worse and none better is too few for a significant "worse", but it still holds.
  const dropped = structuredClone(clear);
  const plain = dropped.spec.tasks.filter((task) => !task.critical).slice(0, 5);
  for (const cell of dropped.cells) {
    cell.score!.pass = !(
      cell.side === 'candidate' && plain.some((task) => task.id === cell.taskId)
    );
  }
  assert.equal(compare(dropped).verdict, 'inconclusive');
  assert.match(releaseGate(dropped).reasons.join(), /More tasks got worse \(5\) than better \(0\)/);
  clear.status = 'incomplete';
  Object.assign(clear.cells[0]!, { state: 'cancelled', score: null });
  assert.equal(releaseGate(clear).release, false);
});

test('failed and cancelled calls count toward the limit, and an empty setting keeps it on', async (t) => {
  for (const value of ['', ' ', undefined])
    assert.equal(new Settings({ EVAL_BUDGET_USD: value }).budgetUsd, 5);
  assert.equal(new Settings({ EVAL_BUDGET_USD: '0' }).budgetUsd, null);
  let calls = 0;
  const { create, finished, act } = await harness(
    t,
    {
      async execute(...args) {
        if (++calls % 2) throw new EngineError('timeout', 'Too slow.');
        return answer.execute(...args);
      },
    },
    true,
    // One dollar per million tokens, so a failed run counts as (6,000 + 256) tokens.
    priced('test-model', '0.013'),
  );
  const { body } = await create().expect(202);
  const run = await finished(body.id);
  assert.equal(run.cells.at(-1)!.error!.kind, 'budget');
  assert.ok(calls < 6);
  // Each resume adds the fees of the runs it repeats, so repeating cannot go on for free.
  await act(run.id, 'resume').expect(202);
  const again = await finished(run.id);
  assert.ok(again.replacedUsd! >= 0.006);
  assert.ok(again.replaced!.baseline + again.replaced!.candidate >= 1);
  const spent = calls;
  await act(run.id, 'resume').expect(202);
  await finished(run.id);
  assert.equal(calls, spent);
});
