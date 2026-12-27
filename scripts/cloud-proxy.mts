// Loopback adapter for hosted model APIs. Hermes and the workbench only ever see
// http://127.0.0.1. Keys stay in this process and are never logged or stored.
import { createServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { cloudModels, providers, type CloudModel, type Provider } from './cloud-models.mjs';
import { vertexAccess } from './vertex.mjs';

interface Reply {
  model?: string;
  choices?: {
    message: { role: string; content: string | null; tool_calls?: unknown };
    finish_reason: string;
  }[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
}
export interface ChatBody {
  model: string;
  messages: unknown[];
  tools?: unknown;
  stream?: boolean;
  max_tokens?: number;
}

export function providerRequest(model: CloudModel, body: ChatBody): Record<string, unknown> {
  const limit = Math.min(8192, Math.max(256, Number(body.max_tokens) || 2048));
  return {
    model: model.id,
    messages: body.messages,
    ...(body.tools ? { tools: body.tools } : {}),
    stream: false,
    ...(model.temperature === null ? {} : { temperature: model.temperature }),
    [providers[model.provider].limitField]: limit,
    reasoning_effort: model.effort,
  };
}

// Reasoning text is dropped. Reasoning tokens are billed as output, so count
// everything that is not prompt when the provider reports a larger total.
export function normalizeReply(model: CloudModel, data: Reply) {
  // Some providers answer with a dated snapshot of the requested model.
  const served = data.model?.replace(/^(models|google)\//, '');
  if (!served || !(served === model.id || served.startsWith(model.id + '-20')))
    throw Error('Unexpected model in the response');
  if (!data.choices?.length) throw Error('Empty response');
  const usage = data.usage && {
    prompt_tokens: data.usage.prompt_tokens,
    completion_tokens: Math.max(
      data.usage.completion_tokens ?? 0,
      (data.usage.total_tokens ?? 0) - data.usage.prompt_tokens,
    ),
    prompt_tokens_details: {
      cached_tokens: data.usage.prompt_tokens_details?.cached_tokens ?? 0,
    },
  };
  return {
    model: model.id,
    choices: data.choices.map(({ message, finish_reason }) => ({
      message: { role: message.role, content: message.content, tool_calls: message.tool_calls },
      finish_reason,
    })),
    usage,
  };
}

export interface Access {
  url: string;
  /** Vertex AI prefixes Google models with their publisher. */
  prefix: string;
  token: () => Promise<string>;
}
/** Each provider that has credentials. Gemini accepts an API key or a Vertex AI service account. */
export function configuredProviders(env: NodeJS.ProcessEnv, send: typeof fetch = fetch) {
  const access = new Map<Provider, Access>();
  for (const [name, { key, url }] of Object.entries(providers) as [
    Provider,
    (typeof providers)[Provider],
  ][]) {
    const value = env[key]?.trim();
    if (value) access.set(name, { url, prefix: '', token: async () => value });
  }
  const file = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (file && !access.has('gemini')) {
    const vertex = vertexAccess(file, env.VERTEX_AI_PROJECT_ID?.trim(), send);
    access.set('gemini', { ...vertex, prefix: 'google/' });
  }
  return access;
}

export function cloudProxy(env: NodeJS.ProcessEnv, send: typeof fetch = fetch) {
  const access = configuredProviders(env, send);
  const enabled = cloudModels.filter((m) => access.has(m.provider));
  return createServer(async (req, res) => {
    const reply = (status: number, value: unknown) => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    if (req.method === 'GET' && req.url === '/v1/models')
      return reply(200, {
        object: 'list',
        data: enabled.map(({ id }) => ({ id, object: 'model' })),
      });
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return reply(404, {});
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 512 * 1024) return reply(413, {});
        chunks.push(Buffer.from(chunk));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as ChatBody;
      const model = enabled.find((m) => m.id === body.model);
      if (!model || !Array.isArray(body.messages) || body.stream !== false) return reply(400, {});
      const { url, prefix, token } = access.get(model.provider)!;
      const deadline = AbortSignal.timeout(115000);
      for (let attempt = 1; ; attempt++) {
        const response = await send(url + '/chat/completions', {
          method: 'POST',
          headers: { authorization: `Bearer ${await token()}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            ...providerRequest(model, body),
            model: prefix + model.id,
          }),
          signal: deadline,
          redirect: 'error',
        });
        if (response.ok) return reply(200, normalizeReply(model, (await response.json()) as Reply));
        // No answer was produced, so repeating a throttled request cannot pick a better one.
        const retry = response.status === 429 || response.status === 503;
        const detail = (await response.text()).slice(0, 300);
        console.error(`${model.id} HTTP ${response.status} attempt ${attempt} ${detail}`);
        if (!retry || attempt === 4) return reply(response.status, { error: 'Provider error' });
        await wait(2000 * 2 ** attempt, undefined, { signal: deadline });
      }
    } catch (e) {
      console.error('Adapter request failed:', e instanceof Error ? e.message : 'unknown');
      return reply(502, { error: 'Hosted model request failed' });
    }
  });
}
