import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { cloudProxy, normalizeReply, providerRequest } from '../scripts/cloud-proxy.mjs';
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

async function start(t: TestContext, env: NodeJS.ProcessEnv, send: typeof fetch) {
  const server = cloudProxy(env, send);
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
  const gemini = providerRequest(find('gemini-4-carbon'), body);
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
