// Loopback adapter for hosted model APIs. Hermes and the workbench only ever see
// http://127.0.0.1. Keys stay in this process and are never logged or stored.
import { createServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { cloudModels, providers, type CloudModel, type Provider } from './cloud-models.mjs';
import { vertexAccess } from './vertex.mjs';

interface ToolCall {
  id: string;
  extra_content?: unknown;
}
interface Reply {
  model?: string;
  choices?: {
    message?: { role: string; content?: string | null; tool_calls?: ToolCall[] };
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
      // Gemini omits the content of a message that only calls a tool, and the whole
      // message when hidden reasoning used up the output limit.
      message: {
        role: message?.role ?? 'assistant',
        content: message?.content ?? null,
        tool_calls: message?.tool_calls,
      },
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
  /** Azure takes its key in its own header. */
  azure?: boolean;
}
/** The key is only ever sent to a Microsoft host, over HTTPS. */
function azureUrl(endpoint: string) {
  const url = URL.canParse(endpoint) ? new URL(endpoint) : undefined;
  if (
    url?.protocol !== 'https:' ||
    !/^[a-z0-9-]+\.(openai|services\.ai|cognitiveservices)\.azure\.com$/.test(url.host)
  )
    throw Error('AZURE_OPENAI_ENDPOINT must look like https://your-resource.openai.azure.com');
  return `${url.origin}/openai/v1`;
}
/** Each provider that has credentials. Gemini accepts an API key or a Vertex AI service account. */
export function configuredProviders(env: NodeJS.ProcessEnv, send: typeof fetch = fetch) {
  const access = new Map<Provider, Access>();
  for (const [name, { key, url }] of Object.entries(providers) as [
    Provider,
    (typeof providers)[Provider],
  ][]) {
    const value = env[key]?.trim();
    // A malformed header value would be echoed in Node's error message.
    if (value && !/^[\x21-\x7e]+$/.test(value)) throw Error(`${key} contains invalid characters.`);
    if (value) access.set(name, { url, prefix: '', token: async () => value });
  }
  // Azure deployments must have the same names as the models.
  const endpoint = env.AZURE_OPENAI_ENDPOINT?.trim();
  const azureKey = env.AZURE_OPENAI_KEY?.trim();
  if (endpoint && azureKey) {
    if (!/^[\x21-\x7e]+$/.test(azureKey))
      throw Error('AZURE_OPENAI_KEY contains invalid characters.');
    const url = azureUrl(endpoint);
    access.set('openai', { url, prefix: '', token: async () => azureKey, azure: true });
  }
  // Many shells already export Google credentials, so Vertex AI also needs an explicit project.
  const file = env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  const project = env.VERTEX_AI_PROJECT_ID?.trim();
  if (file && project && !access.has('gemini')) {
    try {
      access.set('gemini', { ...vertexAccess(file, project, send), prefix: 'google/' });
    } catch {
      console.warn('Skipped Gemini: GOOGLE_APPLICATION_CREDENTIALS is not a service account file.');
    }
  }
  return access;
}

/** Azure only has the models someone deployed. An empty request finds them and produces no answer. */
export async function availableModels(access: Map<Provider, Access>, send: typeof fetch = fetch) {
  const { azure, url, token } = access.get('openai') ?? {};
  const found = await Promise.all(
    cloudModels.map(async (m) => {
      if (m.provider !== 'openai' || !azure) return access.has(m.provider);
      const response = await send(url + '/chat/completions', {
        method: 'POST',
        headers: { 'api-key': await token!(), 'content-type': 'application/json' },
        body: JSON.stringify({ model: m.id, messages: [] }),
        signal: AbortSignal.timeout(15000),
        redirect: 'error',
      }).catch(() => undefined);
      await response?.body?.cancel();
      return !!response && response.status !== 404;
    }),
  );
  return cloudModels.filter((_, i) => found[i]);
}

/** The model on this computer, when it is started next to the hosted ones. */
export interface LocalBackend {
  url: string;
  models: {
    id: string;
    servedId: string;
    context: number;
    revision: string;
    inputPerMillion: number;
    outputPerMillion: number;
  }[];
}

// Gemini attaches a signature to each tool call and requires it back on the next
// turn. Hermes does not carry it, so remember it here for the length of a run.
export function toolSignatures(limit = 200) {
  const saved = new Map<string, unknown>();
  return {
    remember(data: Reply) {
      for (const choice of data.choices ?? [])
        for (const call of choice.message?.tool_calls ?? [])
          if (call.extra_content !== undefined) saved.set(call.id, call.extra_content);
      for (const id of saved.keys()) {
        if (saved.size <= limit) break;
        saved.delete(id);
      }
    },
    restore(messages: unknown[]) {
      return messages.map((message) => {
        const calls = (message as { tool_calls?: ToolCall[] | null }).tool_calls;
        if (!calls?.some((call) => saved.has(call.id))) return message;
        return {
          ...(message as object),
          tool_calls: calls.map((call) =>
            saved.has(call.id) ? { ...call, extra_content: saved.get(call.id) } : call,
          ),
        };
      });
    },
  };
}

function errorCode(text: string) {
  try {
    const body = JSON.parse(text) as unknown;
    const { error } = (Array.isArray(body) ? body[0] : body) as {
      error?: { code?: unknown; status?: unknown };
    };
    return String(error?.status ?? error?.code ?? 'unknown').replace(/[^\w.-]/g, '');
  } catch {
    return 'unknown';
  }
}

export function cloudProxy(
  env: NodeJS.ProcessEnv,
  send: typeof fetch = fetch,
  { models, local }: { models?: CloudModel[]; local?: LocalBackend } = {},
) {
  const access = configuredProviders(env, send);
  const enabled = models ?? cloudModels.filter((m) => access.has(m.provider));
  const signatures = toolSignatures();
  return createServer(async (req, res) => {
    const reply = (status: number, value: unknown) => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    // Only this app's own server may spend on these keys. Browsers always send an Origin.
    if (req.headers.origin || req.headers.host !== `127.0.0.1:${req.socket.localPort}`)
      return reply(403, {});
    if (req.method === 'GET' && req.url === '/v1/models')
      return reply(200, {
        object: 'list',
        data: [...enabled, ...(local?.models ?? [])].map(({ id }) => ({ id, object: 'model' })),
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
      const nearby = local?.models.find((m) => m.id === body.model);
      if (!(model || nearby) || !Array.isArray(body.messages) || body.stream !== false)
        return reply(400, {});
      // Stop paying for an answer once the run was cancelled or timed out.
      const closed = new AbortController();
      res.once('close', () => {
        if (!res.writableEnded) closed.abort();
      });
      const signal = AbortSignal.any([AbortSignal.timeout(115000), closed.signal]);
      if (!model) {
        const response = await send(local!.url + '/chat/completions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...body, model: nearby!.servedId }),
          signal,
          redirect: 'error',
        });
        if (!response.ok) return reply(response.status, { error: 'Local model error' });
        const data = (await response.json()) as Reply;
        if (data.model !== nearby!.servedId) throw Error('Unexpected model in the response');
        return reply(200, { ...data, model: nearby!.id });
      }
      const { url, prefix, token, azure } = access.get(model.provider)!;
      for (let attempt = 1; ; attempt++) {
        const response = await send(url + '/chat/completions', {
          method: 'POST',
          headers: {
            ...(azure
              ? { 'api-key': await token() }
              : { authorization: `Bearer ${await token()}` }),
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            ...providerRequest(model, body),
            model: prefix + model.id,
            messages: signatures.restore(body.messages),
          }),
          signal,
          redirect: 'error',
        });
        if (response.ok) {
          const data = (await response.json()) as Reply;
          signatures.remember(data);
          return reply(200, normalizeReply(model, data));
        }
        // No answer was produced, so repeating a throttled request cannot pick a better one.
        // A model check reports the first answer instead.
        const checking = req.headers['x-evals-check'] === '1';
        const retry = !checking && (response.status === 429 || response.status === 503);
        const detail = await response.text();
        const code = errorCode(detail);
        console.error(`${model.id} HTTP ${response.status} ${code}, attempt ${attempt}`);
        // Google answers 400, not 401, to an API key that it does not accept.
        const refused = checking && /API_KEY_INVALID|API key not valid/.test(detail);
        if (!retry || attempt === 4)
          return reply(refused ? 401 : response.status, { error: 'Provider error' });
        await wait(2000 * 2 ** attempt, undefined, { signal });
      }
    } catch (e) {
      console.error('Adapter request failed:', e instanceof Error ? e.message : 'unknown');
      return reply(502, { error: 'Hosted model request failed' });
    }
  });
}
