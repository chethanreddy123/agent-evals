import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { ModelBoundary } from '../src/server/model-boundary.js';
import { Settings } from '../src/server/settings.js';

const final = {
  model: 'served',
  choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done' } }],
};

// The provider here is a local HTTP fixture. These tests exercise the
// transport boundary without invoking a model or persisting an experiment.
async function channel(t: TestContext, result: unknown = final, useSkill = false) {
  const seen: string[] = [];
  const server = createServer(async (req, res) => {
    let json = '';
    for await (const part of req) json += part.toString();
    seen.push(json);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const settings = new Settings({
    EVAL_BACKEND: JSON.stringify({
      url: `http://127.0.0.1:${address.port}/v1`,
      name: 'Fixture',
      models: [{ id: 'local', servedId: 'served', context: 64000, revision: 'test' }],
    }),
  });
  const backend = settings.backend!;
  const prompt = 'Read this record.';
  const agent = {
    ...settings.sample.baseline,
    model: 'local',
    skill: useSkill ? 'Apply the local rule.' : '',
  };
  const gateway = new ModelBoundary({
    backend,
    agent,
    prompt,
    signal: AbortSignal.timeout(5000),
    root: '/temporary/profile',
    runtime: settings.runtime,
    binding: backend.models[0]!,
  });
  const url = await gateway.listen();
  t.after(() => {
    gateway.close();
    server.closeAllConnections();
    server.close();
  });
  const body = {
    model: 'local',
    messages: [
      { role: 'system', content: 'Working in /temporary/profile.' },
      { role: 'user', content: prompt },
    ],
  };
  async function send(input: unknown = body, token = gateway.token) {
    const response = await fetch(url + '/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(5000),
    });
    await response.text();
    return response.status;
  }
  return { send, body, seen, gateway };
}

test('only the allowed chat request and verified final answer are accepted', async (t) => {
  const { send, body, seen, gateway } = await channel(t);
  assert.equal(await send(body, 'wrong'), 401);
  assert.equal(seen.length, 0);
  assert.equal(
    await send({
      ...body,
      temperature: 1,
      tools: [
        { type: 'function', function: { name: 'todo_list', description: 'list', parameters: {} } },
      ],
    }),
    200,
  );
  const sent = JSON.parse(seen[0]!);
  assert.equal(sent.model, 'served');
  assert.equal(sent.messages[0].content, 'Working in /workspace/eval.');
  assert.equal(sent.temperature, 0);
  assert.equal(sent.max_tokens, 256);
  assert.equal(sent.tools, undefined);
  assert.throws(() => gateway.verifyOutput('Something else'), /observed/);
  gateway.verifyOutput('Done');
  assert.equal(await send(), 400);
  assert.equal(seen.length, 1);
});

test('a missing preloaded skill or changed user prompt prevents inference', async (t) => {
  const missing = await channel(t, final, true);
  assert.equal(await missing.send(), 400);
  assert.equal(missing.seen.length, 0);
  assert.match(missing.gateway.failure!.message, /skill/);
  const changed = await channel(t);
  changed.body.messages[1]!.content = 'Different request';
  assert.equal(await changed.send(), 400);
  assert.equal(changed.seen.length, 0);
});

test('a truncated output, different served model or impossible cache is unscored', async (t) => {
  for (const response of [
    { ...final, model: 'other' },
    { ...final, choices: [{ ...final.choices[0], finish_reason: 'length' }] },
    {
      ...final,
      usage: {
        prompt_tokens: 12,
        completion_tokens: 1,
        prompt_tokens_details: { cached_tokens: 13 },
      },
    },
  ]) {
    const { send, gateway } = await channel(t, response);
    assert.equal(await send(), 400);
    assert.throws(() => gateway.verifyOutput('Done'));
  }
});

test('the system text may arrive as a developer message, and is still checked', async (t) => {
  const { send, body, seen } = await channel(t);
  const [system, user] = body.messages;
  const developer = { ...system!, role: 'developer' };
  assert.equal(await send({ ...body, messages: [developer, user, developer] }), 400);
  assert.equal(seen.length, 0);
  const second = await channel(t);
  assert.equal(await second.send({ ...body, messages: [developer, user] }), 200);
  assert.match(second.seen[0]!, /"role":"developer","content":"Working in \/workspace\/eval\."/);
});

test('a reply stopped by the provider is unscored and names the reason', async (t) => {
  const stopped = { ...final, choices: [{ ...final.choices[0], finish_reason: 'content_filter' }] };
  const { send, gateway } = await channel(t, stopped);
  assert.equal(await send(), 400);
  assert.match(gateway.failure!.message, /without a usable answer\. Its reason: content_filter\./);
});

test('no tool request is forwarded to an agent with tools disabled', async (t) => {
  const { send, gateway } = await channel(t, {
    ...final,
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [
            { id: 'call-1', type: 'function', function: { name: 'todo_list', arguments: '{}' } },
          ],
        },
      },
    ],
  });
  assert.equal(await send(), 400);
  assert.match(gateway.failure!.message, /disabled tool/);
  assert.equal(gateway.steps.length, 0);
});
