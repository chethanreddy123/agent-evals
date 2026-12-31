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
      .max(32),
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

/** How the app is reached when it is shared through a company sign-in proxy. */
export interface Shared {
  host: string;
  origin: string;
  secret: string;
}
function sharedAccess(env: NodeJS.ProcessEnv, bind: string): Shared | null {
  const { EVAL_PUBLIC_URL: address, EVAL_PROXY_SECRET: secret } = env;
  if (!address && !secret) {
    // This app has no login of its own, so it must never face a network unprotected.
    if (bind !== '127.0.0.1')
      throw Error('EVAL_BIND needs EVAL_PUBLIC_URL and EVAL_PROXY_SECRET. See docs/operations.md.');
    return null;
  }
  if (!address || !secret) throw Error('Set EVAL_PUBLIC_URL and EVAL_PROXY_SECRET together.');
  const url = z.url().parse(address);
  const { protocol, host, origin, pathname, search, hash, username } = new URL(url);
  if (protocol !== 'https:' || pathname !== '/' || search || hash || username)
    throw Error('EVAL_PUBLIC_URL must look like https://evals.example.com.');
  if (!/^[\x21-\x7e]{32,256}$/.test(secret))
    throw Error('EVAL_PROXY_SECRET must have 32 to 256 characters without spaces.');
  return { host, origin, secret };
}

/** Checks the address without ever repeating it, because it holds a password. */
function databaseAddress(value: string | undefined) {
  if (!value?.trim()) return null;
  let protocol = '';
  try {
    protocol = new URL(value.trim()).protocol;
  } catch {
    /* refused below */
  }
  if (protocol !== 'postgres:' && protocol !== 'postgresql:')
    throw Error(
      'DATABASE_URL must look like postgres://user:password@host:5432/name. Percent-encode special characters.',
    );
  return value.trim();
}

export class Settings {
  readonly #databaseUrl: string | null;
  readonly port: number;
  readonly bind: string;
  readonly shared: Shared | null;
  readonly data: string;
  readonly hermes: string | null;
  readonly backend: Backend | null;
  readonly sample = readSpec('sample/appointments.json');
  readonly runtime: Runtime;
  /** Experiments this server runs at once. Runs inside one experiment never overlap. */
  readonly workers: number;
  /** Most an experiment may spend on model fees, in USD. 0 turns the limit off. */
  readonly budgetUsd: number | null;
  /** Most all experiments together may spend per UTC day, in USD. Null means no limit. */
  readonly dailyBudgetUsd: number | null;
  /** Null means SQLite in the data folder. Private, so printing the settings cannot show it. */
  get databaseUrl() {
    return this.#databaseUrl;
  }
  /** How long a model check may take, and the pause before the same model can be checked again. */
  readonly check = { timeoutMs: 15000, pauseMs: 10000 };
  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.port = z.coerce
      .number()
      .int()
      .min(1024)
      .max(65535)
      .parse(env.EVAL_PORT ?? 4321);
    this.bind = z.union([z.ipv4(), z.ipv6()]).parse(env.EVAL_BIND || '127.0.0.1');
    this.shared = sharedAccess(env, this.bind);
    this.#databaseUrl = databaseAddress(env.DATABASE_URL);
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
    this.workers = z.coerce
      .number()
      .int()
      .min(1)
      .max(8)
      .parse(env.EVAL_WORKERS?.trim() || 1);
    this.budgetUsd =
      z.coerce
        .number()
        .min(0)
        .max(10000)
        .parse(env.EVAL_BUDGET_USD?.trim() || 5) || null;
    // On by default once other people can start experiments. Off on a laptop.
    const together = this.shared || this.#databaseUrl;
    this.dailyBudgetUsd =
      z.coerce
        .number()
        .min(0)
        .max(100000)
        .parse(env.EVAL_DAILY_BUDGET_USD?.trim() || (together ? 25 : 0)) || null;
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
      budgetUsd: this.budgetUsd,
    });
    if (!this.backend)
      return status(
        'You are viewing recorded results. You can inspect, rescore and export them. No model is connected.',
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
          ? 'Hermes and the configured models are available.'
          : 'No configured models matched the model server.',
        available,
      );
    } catch {
      return status('Cannot reach the model server. Recorded results are still available.');
    }
  }
}
