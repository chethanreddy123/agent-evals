import { accessSync, constants, readFileSync, realpathSync } from 'node:fs';
import { delimiter, resolve } from 'node:path';
import { z } from 'zod';
import { PROTOCOL, CHECK_VERSION, agentSchema, specSchema } from '../shared/contract.js';
import type { Runtime, Health } from '../shared/contract.js';

const rate = z.number().min(0).max(10000).nullable().default(null);
const backendSchema = z
  .strictObject({
    url: z
      .string()
      .url()
      .refine((value) => {
        const u = new URL(value);
        return (
          u.protocol === 'http:' &&
          u.hostname === '127.0.0.1' &&
          Boolean(u.port) &&
          !u.username &&
          !u.password &&
          !u.hash &&
          !u.search &&
          u.pathname === '/v1'
        );
      }, 'Only a local OpenAI-compatible URL on http://127.0.0.1:PORT/v1 is supported.'),
    name: z.string().trim().min(1).max(80),
    models: z
      .array(
        z.strictObject({
          id: agentSchema.shape.model,
          servedId: z.string().min(1).max(512),
          context: z.number().int().min(64000).max(2097152),
          revision: z.string().min(1).max(172),
          inputPerMillion: rate,
          outputPerMillion: rate,
        }),
      )
      .min(1)
      .max(12),
  })
  .refine(
    (v) => new Set(v.models.map((m) => m.id)).size === v.models.length,
    'Model IDs must be unique.',
  );
export type Backend = z.infer<typeof backendSchema>;
export type Binding = Backend['models'][number];

function commandPath(value: string) {
  const paths = value.includes('/')
    ? [value]
    : (process.env.PATH ?? '')
        .split(delimiter)
        .filter(Boolean)
        .map((p) => resolve(p, value));
  for (const p of paths) {
    try {
      accessSync(p, constants.X_OK);
      return realpathSync(p);
    } catch {
      /* try the next PATH entry */
    }
  }
  return null;
}
export const readSpec = (path: string) => specSchema.parse(JSON.parse(readFileSync(path, 'utf8')));

export class Settings {
  readonly port: number;
  readonly data: string;
  readonly hermes: string | null;
  readonly backend: Backend | null;
  readonly sample = readSpec('sample/appointments.json');
  readonly runtime: Runtime;
  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.port = z.coerce
      .number()
      .int()
      .min(1024)
      .max(65535)
      .parse(env.EVAL_PORT ?? 4321);
    this.data = resolve(env.EVAL_DATA ?? '.local/data');
    this.hermes = commandPath(env.HERMES_BIN || 'hermes');
    this.backend = env.EVAL_BACKEND ? backendSchema.parse(JSON.parse(env.EVAL_BACKEND)) : null;
    if (this.backend) {
      const first = this.backend.models[0]!.id;
      for (const side of ['baseline', 'candidate'] as const) {
        if (!this.backend.models.some((model) => model.id === this.sample[side].model))
          this.sample[side].model = first;
      }
    }
    this.runtime = {
      engine: env.EVAL_ENGINE || 'Hermes Agent CLI · one-shot',
      endpoint: this.backend?.name ?? 'No inference endpoint',
      models:
        this.backend?.models.map(
          ({ id, context, inputPerMillion, outputPerMillion, revision }) => ({
            id,
            context,
            inputPerMillion,
            outputPerMillion,
            revision,
          }),
        ) ?? [],
      protocol: PROTOCOL,
      grader: CHECK_VERSION,
      temperature: 0,
      maxTokens: z.coerce
        .number()
        .int()
        .min(256)
        .max(8192)
        .parse(env.EVAL_MAX_TOKENS ?? 256),
      maxCalls: 3,
      timeoutMs: z.coerce
        .number()
        .int()
        .min(1000)
        .max(600000)
        .parse(env.EVAL_TIMEOUT_MS ?? 120000),
    };
  }
  async health(): Promise<Health> {
    const status = (reason: string, enabledModels: string[] = []): Health => ({
      reason,
      enabledModels,
      ready: enabledModels.length > 0,
      runtime: this.runtime,
    });
    if (!this.backend)
      return status(
        'Review the recorded experiment or rescore its answers. Start live mode to run new prompts.',
      );
    if (!this.hermes) return status('The Hermes CLI is unavailable. Check HERMES_BIN and restart.');
    try {
      const res = await fetch(this.backend.url + '/models', {
        signal: AbortSignal.timeout(2000),
        redirect: 'error',
      });
      if (!res.ok) throw Error();
      const body = z
        .object({ data: z.array(z.object({ id: z.string() })) })
        .parse(await res.json());
      const ids = new Set(body.data.map((m) => m.id));
      const available = this.backend.models.filter((m) => ids.has(m.servedId)).map((m) => m.id);
      return status(
        available.length
          ? 'Hermes and the local model endpoint are available.'
          : 'No configured models matched the model server.',
        available,
      );
    } catch {
      return status('Cannot reach the local model server. Recorded results are still available.');
    }
  }
}
