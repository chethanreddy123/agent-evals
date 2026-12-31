import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import {
  availableModels,
  cloudProxy,
  configuredProviders,
  normalizeReply,
  providerRequest,
  type ChatBody,
  type LocalBackend,
} from '../scripts/cloud-proxy.mjs';
import { cloudModels } from '../scripts/cloud-models.mjs';

const find = (id: string) => cloudModels.find((m) => m.id === id)!;
const body = {
  model: 'glm-5.4',
  stream: false,
  max_tokens: 2048,
  messages: [{ role: 'user', content: 'Hello' }],
};
const answer = {
  model: 'glm-5.4',
  choices: [
    {
      finish_reason: 'stop',
      message: { role: 'assistant', content: 'Hi', reasoning_content: 'private' },
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 15 },
};

async function start(
  t: TestContext,
  env: NodeJS.ProcessEnv,
  send: typeof fetch,
  options?: { local?: LocalBackend },
) {
  const server = cloudProxy(env, send, options);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  const post = (value: unknown) =>
    fetch(url + '/chat/completions', { method: 'POST', body: JSON.stringify(value) });
  return { url, post };
}

test('each provider receives its supported output limit and temperature', () => {
  const openai = providerRequest(find('gpt-6.3-astra'), body);
  assert.equal(openai.max_completion_tokens, 2048);
  assert.ok(!('max_tokens' in openai) && !('temperature' in openai));
  const gemini = providerRequest(find('gemini-4-hydrogen'), body);
  assert.equal(gemini.max_tokens, 2048);
  assert.equal(gemini.temperature, 0);
});

test('reasoning text is removed and hidden reasoning tokens are still counted', () => {
  const reply = normalizeReply(find('glm-5.4'), structuredClone(answer));
  assert.ok(!JSON.stringify(reply).includes('private'));
  assert.equal(reply.usage?.completion_tokens, 5);
});

test('a dated snapshot is accepted and a different model is rejected', () => {
  const luna = find('gpt-6-luna');
  const from = (model: string) => normalizeReply(luna, { ...structuredClone(answer), model });
  assert.equal(from('gpt-6-luna-2026-11-02').model, 'gpt-6-luna');
  assert.throws(() => from('gpt-6-luna-mini'), /Unexpected model/);
});

test('only models with a configured key are offered and the key goes only to its provider', async (t) => {
  const seen: { url: string; auth: string | null }[] = [];
  const { url, post } = await start(t, { ZHIPU_AI_API_KEY: 'test-key' }, async (input, init) => {
    seen.push({ url: String(input), auth: new Headers(init?.headers).get('authorization') });
    return Response.json(answer);
  });
  const listed = (await (await fetch(url + '/models')).json()) as { data: { id: string }[] };
  assert.deepEqual(
    listed.data.map((m) => m.id),
    ['glm-5.4', 'glm-5.3'],
  );
  assert.equal((await post({ ...body, model: 'gpt-6-luna' })).status, 400);
  const response = await post(body);
  assert.equal(response.status, 200);
  assert.ok(!(await response.text()).includes('test-key'));
  assert.deepEqual(seen, [
    { url: 'https://api.z.ai/api/paas/v4/chat/completions', auth: 'Bearer test-key' },
  ]);
});

test('a rejected request is reported once and never retried', async (t) => {
  let calls = 0;
  const { post } = await start(t, { ZHIPU_AI_API_KEY: 'test-key' }, async () => {
    calls++;
    return new Response('bad request', { status: 400 });
  });
  assert.equal((await post(body)).status, 400);
  assert.equal(calls, 1);
});

test('a Vertex service account signs in once and calls the publisher model', async (t) => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const dir = mkdtempSync(join(tmpdir(), 'vertex-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, 'account.json');
  writeFileSync(
    file,
    JSON.stringify({
      type: 'service_account',
      client_email: 'runner@example.test',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }),
  );
  const calls: string[] = [];
  const { post } = await start(
    t,
    { GOOGLE_APPLICATION_CREDENTIALS: file, VERTEX_AI_PROJECT_ID: 'example' },
    async (url, init) => {
      calls.push(String(url));
      if (String(url).includes('oauth2')) {
        const jwt = (init?.body as URLSearchParams).get('assertion')!.split('.');
        const valid = createVerify('RSA-SHA256').update(`${jwt[0]}.${jwt[1]}`);
        assert.ok(valid.verify(publicKey, jwt[2]!, 'base64url'));
        return Response.json({ access_token: 'short-lived', expires_in: 3600 });
      }
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer short-lived');
      const { model } = JSON.parse(String(init?.body)) as { model: string };
      assert.equal(model, 'google/gemini-4-hydrogen');
      return Response.json({ ...answer, model });
    },
  );
  for (let i = 0; i < 2; i++)
    assert.equal((await post({ ...body, model: 'gemini-4-hydrogen' })).status, 200);
  assert.equal(calls.filter((url) => url.includes('oauth2')).length, 1);
  assert.match(calls.at(-1)!, /projects\/example\/locations\/global/);
});

test('an Azure key goes only to its own Microsoft address', async (t) => {
  const env = {
    AZURE_OPENAI_ENDPOINT: 'https://example.openai.azure.com/',
    AZURE_OPENAI_KEY: 'azure-key',
    OPENAI_API_KEY: 'other-key',
  };
  const { post } = await start(t, env, async (url, init) => {
    assert.equal(String(url), 'https://example.openai.azure.com/openai/v1/chat/completions');
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('api-key'), 'azure-key');
    assert.equal(headers.get('authorization'), null);
    return Response.json({ ...answer, model: 'gpt-6-luna-2026-10-01' });
  });
  assert.equal((await post({ ...body, model: 'gpt-6-luna' })).status, 200);
  for (const bad of ['http://example.openai.azure.com', 'https://openai.azure.com.example.test'])
    assert.throws(
      () => configuredProviders({ ...env, AZURE_OPENAI_ENDPOINT: bad }),
      /AZURE_OPENAI_ENDPOINT must look like/,
    );
});

test('only models deployed on Azure are offered', async () => {
  const access = configuredProviders({
    AZURE_OPENAI_ENDPOINT: 'https://example.openai.azure.com',
    AZURE_OPENAI_KEY: 'azure-key',
    ZHIPU_AI_API_KEY: 'test-key',
  });
  const models = await availableModels(access, async (_url, init) => {
    const { model, messages } = JSON.parse(String(init?.body)) as ChatBody;
    assert.deepEqual(messages, []);
    return new Response('{}', { status: model === 'gpt-6-luna' ? 400 : 404 });
  });
  assert.deepEqual(
    models.map((m) => m.id),
    ['glm-5.4', 'glm-5.3', 'gpt-6-luna'],
  );
});

test('a local model can run next to the hosted ones and gets no key', async (t) => {
  const served = '/models/small';
  const local = {
    url: 'http://127.0.0.1:9/v1',
    models: [
      {
        id: 'small',
        servedId: served,
        context: 1000,
        revision: 'small@1',
        inputPerMillion: 0,
        outputPerMillion: 0,
      },
    ],
  };
  const { post } = await start(
    t,
    { ZHIPU_AI_API_KEY: 'test-key' },
    async (url, init) => {
      assert.equal(String(url), 'http://127.0.0.1:9/v1/chat/completions');
      assert.equal(new Headers(init?.headers).get('authorization'), null);
      assert.equal((JSON.parse(String(init?.body)) as ChatBody).model, served);
      return Response.json({ ...answer, model: served });
    },
    { local },
  );
  const reply = await post({ ...body, model: 'small' });
  assert.equal(reply.status, 200);
  assert.equal(((await reply.json()) as { model: string }).model, 'small');
});

test('unrelated Google credentials never enable or break another provider', () => {
  const file = '/missing/account.json';
  const names = (env: NodeJS.ProcessEnv) => [...configuredProviders(env).keys()];
  const other = { OPENAI_API_KEY: 'test-key', GOOGLE_APPLICATION_CREDENTIALS: file };
  assert.deepEqual(names(other), ['openai']);
  assert.deepEqual(names({ ...other, VERTEX_AI_PROJECT_ID: 'example' }), ['openai']);
  assert.throws(() => names({ OPENAI_API_KEY: 'bad\nkey' }), /OPENAI_API_KEY contains/);
});

test('a web page cannot use the adapter', async (t) => {
  const { url } = await start(t, { ZHIPU_AI_API_KEY: 'test-key' }, () => assert.fail('No call'));
  const response = await fetch(url + '/chat/completions', {
    method: 'POST',
    headers: { origin: 'https://example.test' },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 403);
});

test('a cancelled run stops the provider request', async (t) => {
  let aborted: () => void;
  const stopped = new Promise<void>((resolve) => (aborted = resolve));
  const cancel = new AbortController();
  const { url } = await start(
    t,
    { ZHIPU_AI_API_KEY: 'test-key' },
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init!.signal!.addEventListener('abort', () => {
          aborted();
          reject(new Error('stopped'));
        });
        cancel.abort();
      }),
  );
  await assert.rejects(
    fetch(url + '/chat/completions', {
      method: 'POST',
      body: JSON.stringify(body),
      signal: cancel.signal,
    }),
  );
  await stopped;
});

test('a Gemini tool call keeps its signature between turns', async (t) => {
  const sent: { messages: { tool_calls?: object[] }[] }[] = [];
  const call = { id: 'call-1', type: 'function', function: { name: 'todo_list', arguments: '{}' } };
  const extra_content = { google: { thought_signature: 'opaque' } };
  const { post } = await start(t, { GEMINI_API_KEY: 'test-key' }, async (_url, init) => {
    sent.push(JSON.parse(String(init?.body)));
    const message = { role: 'assistant', tool_calls: [{ ...call, extra_content }] };
    return Response.json({
      ...answer,
      model: 'gemini-4-hydrogen',
      choices: [{ finish_reason: 'tool_calls', message }],
    });
  });
  const first = { ...body, model: 'gemini-4-hydrogen' };
  const reply = (await (await post(first)).json()) as { choices: { message: object }[] };
  assert.equal((reply.choices[0]!.message as { content: unknown }).content, null);
  const assistant = { role: 'assistant', content: null, tool_calls: [call] };
  const result = { role: 'tool', tool_call_id: 'call-1', content: 'ok' };
  await post({ ...first, messages: [...body.messages, assistant, result] });
  assert.deepEqual(sent[1]!.messages[1]!.tool_calls, [{ ...call, extra_content }]);
});

test('a reply cut off during reasoning keeps its finish reason', () => {
  const model = cloudModels.find((m) => m.id === 'gemini-3.8-flash')!;
  const reply = normalizeReply(model, {
    model: 'google/gemini-3.8-flash',
    choices: [{ finish_reason: 'length' }],
    usage: { prompt_tokens: 100, completion_tokens: 0, total_tokens: 2148 },
  });
  assert.equal(reply.choices[0]!.finish_reason, 'length');
  assert.equal(reply.choices[0]!.message.content, null);
  assert.equal(reply.usage!.completion_tokens, 2048);
});
