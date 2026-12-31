process.env.EVAL_LOG = 'off';
import 'reflect-metadata';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import request from 'supertest';
import { cloudProxy } from '../scripts/cloud-proxy.mjs';
import { createApplication } from '../src/server/app.js';
import { Coordinator } from '../src/server/coordinator.js';
import { Settings } from '../src/server/settings.js';
import { testDatabase } from './database.js';

const SECRET = 'secret-provider-key';
const reply = {
  model: 'glm-5.4',
  choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'OK' } }],
};

/** The real app and the real adapter for hosted models. Only the provider is fake. */
async function setup(t: TestContext, send: typeof fetch) {
  const provider = cloudProxy({ ZHIPU_AI_API_KEY: SECRET }, send);
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`;
  const models = ['glm-5.4', 'glm-5.3'].map((id) => ({
    id,
    servedId: id,
    context: 64000,
    revision: 'test',
  }));
  const settings = new Settings({ EVAL_BACKEND: JSON.stringify({ url, name: 'Fake', models }) });
  settings.check.pauseMs = 0;
  settings.health = async () => ({
    ready: true,
    enabledModels: ['glm-5.4', 'glm-5.3'],
    runtime: settings.runtime,
    reason: '',
    budgetUsd: null,
  });
  const database = await testDatabase();
  const coordinator = new Coordinator(settings, await database.open(), {
    // Stands in for a run that is still working.
    async execute(_agent, _prompt, _runtime, signal) {
      await wait(10000, null, { signal });
      throw Error('Not reached');
    },
  });
  const app = await createApplication(coordinator, 4321);
  t.after(async () => {
    await app.close();
    provider.closeAllConnections();
    provider.close();
    await database.remove();
  });
  t.mock.method(console, 'error', () => {});
  const http = request(app.getHttpServer());
  const headers = { Host: '127.0.0.1:4321', Origin: 'http://127.0.0.1:4321' };
  const check = (body: object = { model: 'glm-5.4' }) =>
    http.post('/api/models/check').set(headers).send(body);
  const start = () =>
    http
      .post('/api/experiments')
      .set({ ...headers, 'Idempotency-Key': randomUUID() })
      .send({ mode: 'live', spec: settings.sample });
  return { check, start, http, headers, settings, provider, url };
}
/** A provider that answers only when the request is given up. */
const silent: typeof fetch = (_url, init) =>
  new Promise((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new Error('stopped')));
  });

test('a working model reports its time, after one short message', async (t) => {
  const sent: { messages: object[]; max_tokens: number }[] = [];
  const { check } = await setup(t, async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    return Response.json(reply);
  });
  const { body } = await check().expect(200);
  assert.deepEqual(Object.keys(body).sort(), ['checkedAt', 'model', 'ms', 'ok', 'problem']);
  assert.equal(body.model, 'glm-5.4');
  assert.equal(body.ok, true);
  assert.equal(body.problem, null);
  assert.ok(Number.isInteger(body.ms) && Date.parse(body.checkedAt) > 0);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0]!.messages, [{ role: 'user', content: 'Reply with OK.' }]);
  assert.ok(sent[0]!.max_tokens <= 256);
});

test('each failure has one plain reason, one attempt and no private detail', async (t) => {
  const logged = t.mock.method(console, 'log', () => {});
  delete process.env.EVAL_LOG;
  t.after(() => (process.env.EVAL_LOG = 'off'));
  let status = 0;
  let calls = 0;
  let detail = '';
  const { check, url } = await setup(t, async () => {
    calls++;
    return new Response(detail, { status });
  });
  const cases: [number, RegExp, string?][] = [
    [401, /key is missing or was refused/],
    [403, /key is missing or was refused/],
    [400, /key is missing or was refused/, 'API key not valid. Please pass a valid API key.'],
    [429, /limit is reached/],
    [404, /does not know this model/],
    [503, /cannot be reached/],
    [500, /error or an unusable answer/],
    [200, /cannot be reached/, '{}'],
  ];
  for (const [code, expected, message = ''] of cases) {
    status = code;
    calls = 0;
    detail = message || JSON.stringify({ error: { message: `Bad ${SECRET} in /home/me/.env` } });
    const response = await check().expect(200);
    assert.equal(response.body.ok, false);
    assert.match(response.body.problem, expected, `HTTP ${code}`);
    assert.equal(calls, 1, `HTTP ${code} must not be repeated`);
    for (const secret of [SECRET, '/home/me', url, 'Bad ', 'Please pass'])
      assert.ok(!response.text.includes(secret), `${secret} leaked for HTTP ${code}`);
  }
  const lines = logged.mock.calls.map((call) => String(call.arguments[0]));
  assert.equal(lines.filter((line) => line.includes('"action":"check"')).length, cases.length);
  assert.ok(!lines.some((line) => line.includes(SECRET) || line.includes(url)));
});

test('a model that never answers times out, and a stopped server is not reachable', async (t) => {
  const { check, settings, provider } = await setup(t, silent);
  settings.check.timeoutMs = 80;
  const slow = await check().expect(200);
  assert.equal(slow.body.ok, false);
  assert.match(slow.body.problem, /too long/);
  provider.closeAllConnections();
  await new Promise((resolve) => provider.close(resolve));
  const gone = await check().expect(200);
  assert.match(gone.body.problem, /cannot be reached/);
});

test('only a connected model can be checked, from this app', async (t) => {
  const { check, http, headers } = await setup(t, () => assert.fail('No call'));
  // The first is a real hosted model, but this app has no key for it.
  for (const body of [{ model: 'gpt-6-luna' }, {}, { model: 5 }, { model: 'glm-5.4', url: 'x' }]) {
    const response = await check(body).expect(400);
    assert.equal(response.body.message, 'Choose a model that is connected in this app.');
  }
  const post = (extra: object) =>
    http
      .post('/api/models/check')
      .set({ ...headers, ...extra })
      .send({ model: 'glm-5.4' });
  await post({ Origin: 'https://example.test' }).expect(403);
  await post({ Host: 'example.test' }).expect(403);
  await http
    .post('/api/models/check')
    .set({ ...headers, 'Content-Type': 'text/plain' })
    .send('{"model":"glm-5.4"}')
    .expect(415);
});

test('repeated clicks send one message, and other models stay available', async (t) => {
  let calls = 0;
  const { check, settings } = await setup(t, async (_url, init) => {
    calls++;
    await wait(50);
    return Response.json({ ...reply, model: JSON.parse(String(init?.body)).model });
  });
  settings.check.pauseMs = 60000;
  const both = await Promise.all([check(), check()]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 429]);
  const again = await check().expect(429);
  assert.match(again.body.message, /^Checked just now\. Try again in \d+ s\.$/);
  assert.equal(calls, 1);
  await check({ model: 'glm-5.3' }).expect(200);
  assert.equal(calls, 2);
});

test('a check waits for a running experiment, and a new experiment stops a check', async (t) => {
  let asked: () => void;
  const started = new Promise<void>((resolve) => (asked = resolve));
  const { check, start, http, headers } = await setup(t, (url, init) => {
    asked();
    return silent(url, init);
  });
  const checking = check().then((response) => response);
  await started;
  const { body: run } = await start().expect(202);
  const stopped = await checking;
  assert.equal(stopped.status, 409);
  assert.match(stopped.body.message, /experiment started/);
  const refused = await check().expect(409);
  assert.match(refused.body.message, /An experiment is running/);
  await http.post(`/api/experiments/${run.id}/cancel`).set(headers).send({}).expect(200);
});
