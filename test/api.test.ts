import 'reflect-metadata';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import request from 'supertest';
import { Settings } from '../src/server/settings.js';
import { Coordinator } from '../src/server/coordinator.js';
import { Store } from '../src/server/store.js';
import { createApplication } from '../src/server/app.js';
import { EngineError } from '../src/server/model-boundary.js';
import type { Inference } from '../src/server/hermes.js';
import { digest } from '../src/server/protocol.js';
import type { Experiment } from '../src/shared/contract.js';

async function harness(t: TestContext, runner: Inference, available = true) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-api-'));
  const settings = new Settings({});
  settings.health = async () => ({
    ready: available,
    enabledModels: available ? [settings.sample.baseline.model] : [],
    runtime: settings.runtime,
    reason: 'No local provider.',
  });
  const coordinator = new Coordinator(settings, new Store(dir), runner);
  const app = await createApplication(coordinator, 4321);
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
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
  return { http, headers, body, create, finished, get };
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

test('abort an in-flight attempt and block a second expensive launch', async (t) => {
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
  await create().expect(409);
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
