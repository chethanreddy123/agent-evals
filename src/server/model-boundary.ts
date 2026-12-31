import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Config, Runtime, Step, Failure, Trace } from '../shared/contract.js';
import type { Backend, Binding } from './settings.js';
import { digest } from './protocol.js';

export class EngineError extends Error {
  /** What was observed before the failure. It explains the run and is never scored. */
  trace: Trace | null = null;
  constructor(
    readonly kind: Failure['kind'],
    message: string,
  ) {
    super(message);
  }
}
const message = z.object({
  // Hermes sends its system text to GPT-5 models as "developer".
  role: z.enum(['system', 'developer', 'user', 'assistant', 'tool']),
  content: z.string().nullable(),
  tool_call_id: z.string().optional(),
  tool_calls: z
    .array(
      z.object({
        id: z.string(),
        type: z.literal('function'),
        function: z.object({ name: z.literal('todo_list'), arguments: z.string().max(8192) }),
      }),
    )
    .nullable()
    .optional(),
});
const chat = z.object({
  model: z.string(),
  stream: z.literal(false).optional(),
  messages: z.array(message).min(2).max(12),
  tools: z
    .array(
      z.object({
        type: z.literal('function'),
        function: z.object({
          name: z.literal('todo_list'),
          description: z.string(),
          parameters: z.record(z.string(), z.unknown()),
        }),
      }),
    )
    .max(1)
    .optional(),
});
const count = z.number().int().nonnegative();
/** Any other reason, such as a content filter, means there is no answer to grade. */
export const usableFinish = (reason: string) => ['stop', 'tool_calls', 'length'].includes(reason);
export const completion = z.object({
  model: z.string(),
  choices: z
    .array(
      z.object({
        message,
        finish_reason: z.string().max(200),
      }),
    )
    .length(1),
  usage: z
    .object({
      prompt_tokens: count,
      completion_tokens: count,
      prompt_tokens_details: z.object({ cached_tokens: count.optional() }).nullish(),
    })
    .refine(
      (u) => (u.prompt_tokens_details?.cached_tokens ?? 0) <= u.prompt_tokens,
      'Invalid cache count',
    )
    .nullish(),
});
function respond(res: ServerResponse, status: number, object: unknown) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(object));
}
export async function readLimited(input: AsyncIterable<Uint8Array>) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of input) {
    size += chunk.length;
    if (size > 512 * 1024)
      throw new EngineError('invalid', 'Message exceeds the local inference limit.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
export interface CallOptions {
  backend: Backend;
  binding: Binding;
  runtime: Runtime;
  agent: Config;
  root: string;
  prompt: string;
  signal: AbortSignal;
}
/*
 * One per Hermes process. Measure what was actually offered to the model,
 * constrain the capability surface, and never log the whole system prompt.
 * No answer key or rubric is accepted by this interface.
 */
export class ModelBoundary {
  readonly token = randomBytes(24).toString('hex');
  readonly steps: Step[] = [];
  readonly server = createServer({ requestTimeout: 15000, maxHeaderSize: 8192 }, (req, res) => {
    void this.handle(req, res);
  });
  private busy = false;
  private finished = false;
  private response = '';
  failure: EngineError | null = null;
  constructor(private readonly options: CallOptions) {}
  async listen() {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = this.server.address();
    if (!addr || typeof addr === 'string')
      throw new EngineError('unavailable', 'Local trace listener failed.');
    return `http://127.0.0.1:${addr.port}/v1`;
  }
  close() {
    this.server.close();
    this.server.closeAllConnections();
  }
  verifyOutput(text: string) {
    if (this.failure) throw this.failure;
    if (!this.finished || this.response.trim() !== text.trim() || !this.steps.length)
      throw new EngineError('invalid', 'Hermes did not return the observed final completion.');
  }
  private async handle(req: IncomingMessage, res: ServerResponse) {
    if (req.method === 'GET' && req.url === '/v1/models') {
      return respond(res, 200, {
        object: 'list',
        data: [{ id: this.options.agent.model, object: 'model' }],
      });
    }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') return respond(res, 404, {});
    if (req.headers.authorization !== `Bearer ${this.token}`) return respond(res, 401, {});
    if (
      this.busy ||
      this.finished ||
      this.failure ||
      this.steps.length >= this.options.runtime.maxCalls
    ) {
      return respond(res, 400, {
        error: { message: 'Run budget exhausted or request already handled.' },
      });
    }
    this.busy = true;
    try {
      const body = chat.parse(await readLimited(req));
      const { prompt, agent, backend, binding, root, signal, runtime } = this.options;
      const [system, user] = body.messages;
      if (
        body.model !== agent.model ||
        !(system?.role === 'system' || system?.role === 'developer') ||
        !system.content ||
        user?.role !== 'user' ||
        user.content !== prompt ||
        body.messages.slice(2).some((m) => m.role !== 'tool' && m.role !== 'assistant')
      ) {
        throw new EngineError(
          'invalid',
          'Unexpected model, input or injected message. Check the Hermes version.',
        );
      }
      // Normalize only the randomized working directory in the Hermes system text.
      system.content = system.content.replaceAll(root, '/workspace/eval');
      const hasSkill = system.content.includes('name: desk-rule');
      const hasMemory = system.content.includes('Desk memory snapshot');
      if (
        hasSkill !== Boolean(agent.skill) ||
        hasMemory !== Boolean(agent.memory) ||
        (hasSkill && !system.content.includes(agent.skill)) ||
        (hasMemory && !system.content.includes(agent.memory))
      ) {
        throw new EngineError(
          'invalid',
          'Hermes did not load the requested skill or memory. This is not a scored answer.',
        );
      }
      const tools = agent.tools === 'todo' ? body.tools : undefined;
      if (agent.tools === 'todo' && tools?.[0]?.function.name !== 'todo_list')
        throw new EngineError('invalid', 'Expected the task-list tool.');
      const payload = {
        model: binding.servedId,
        messages: body.messages,
        stream: false,
        temperature: runtime.temperature,
        max_tokens: runtime.maxTokens,
        ...(tools ? { tools } : {}),
      };
      const begin = performance.now();
      const upstream = await fetch(backend.url + '/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
        redirect: 'error',
      });
      if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel();
        throw new EngineError('provider', `Model server returned HTTP ${upstream.status}.`);
      }
      const response = completion.parse(await readLimited(upstream.body));
      const choice = response.choices[0]!,
        reply = choice.message;
      if (response.model !== binding.servedId || reply.role !== 'assistant')
        throw new EngineError('invalid', 'The model server answered as a different model or role.');
      if (!usableFinish(choice.finish_reason))
        throw new EngineError(
          'invalid',
          `The model ended without a usable answer. Its reason: ${choice.finish_reason.replace(/[^\w .:-]/g, '').slice(0, 60) || 'none'}.`,
        );
      const calls = reply.tool_calls ?? [];
      if (
        (calls.length && !tools) ||
        calls.length > 1 ||
        (!calls.length && choice.finish_reason === 'tool_calls')
      ) {
        throw new EngineError(
          'invalid',
          'Model requested a disabled tool or invalid number of calls.',
        );
      }
      const tokens = response.usage;
      this.steps.push({
        turn: this.steps.length + 1,
        elapsedMs: Math.round(performance.now() - begin),
        requestHash: digest({ ...payload, model: agent.model }),
        systemHash: digest(system.content),
        skillLoaded: hasSkill,
        memoryLoaded: hasMemory,
        tools: tools?.map((x) => x.function.name) ?? [],
        finish: choice.finish_reason,
        usage: tokens
          ? {
              input: tokens.prompt_tokens,
              output: tokens.completion_tokens,
              cached: tokens.prompt_tokens_details?.cached_tokens ?? null,
            }
          : null,
        calls: calls.map((t) => ({
          name: t.function.name,
          arguments: t.function.arguments.slice(0, 2000),
        })),
        observations: body.messages
          .filter((m) => m.role === 'tool')
          .slice(-1)
          .map((m) => (m.content || '').slice(0, 2000)),
      });
      if (choice.finish_reason === 'length')
        throw new EngineError('invalid', 'Model exhausted the output budget. Run left unscored.');
      if (!calls.length) {
        this.finished = true;
        this.response = reply.content ?? '';
      }
      respond(res, 200, {
        ...response,
        model: agent.model,
        object: 'chat.completion',
        created: Math.floor(Date.now() / 1000),
        id: `response-${this.steps.length}`,
      });
    } catch (e) {
      this.failure =
        e instanceof EngineError
          ? e
          : e instanceof z.ZodError
            ? new EngineError(
                'invalid',
                'Unexpected Hermes or model response shape. Check versions and tools.',
              )
            : new EngineError(
                'provider',
                'Model request failed. Verify that the local server is running.',
              );
      respond(res, 400, { error: { message: this.failure.message } });
    } finally {
      this.busy = false;
    }
  }
}
