import { z } from 'zod';

export const sides = ['baseline', 'candidate'] as const;
export type Side = (typeof sides)[number];
export const MAX_CELLS = 200;
export const CHECK_VERSION = 'checks-1';
export const PROTOCOL = 'paired-v1';

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1, 'Enter some text.')
    .max(max)
    .regex(/^[^\u0000-\u001f\u007f]+$/, 'Use a single line.');
const message = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .regex(/^[^\x00]*$/, 'Remove null bytes.');
const required = (max: number) => message(max).refine((s) => s.length > 0, 'Enter some text.');
const label = line(48);
const scalar = z.union([z.string().max(300), z.number().finite(), z.boolean(), z.null()]);
const key = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z_0-9-]{0,47}$/)
  .refine((k) => !['prototype', 'constructor', 'toString'].includes(k), 'Reserved key.');
const terms = z.array(line(120)).max(12);
export const checkSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('exact'), expected: required(2048), ignoreCase: z.boolean() }),
    z.strictObject({
      kind: z.literal('json'),
      expected: z
        .record(key, scalar)
        .refine(
          (d) => Object.keys(d).length >= 1 && Object.keys(d).length <= 12,
          'Expect 1 to 12 scalar fields.',
        ),
      strict: z.boolean(),
    }),
    z.strictObject({
      kind: z.literal('phrases'),
      all: terms,
      none: terms,
      ignoreCase: z.boolean(),
    }),
  ])
  .superRefine((check, ctx) => {
    if (check.kind !== 'phrases') return;
    const clean = (s: string) => (check.ignoreCase ? s.toLowerCase() : s);
    const values = check.all.concat(check.none).map(clean);
    if (check.all.length === 0)
      ctx.addIssue({ code: 'custom', message: 'Require at least one phrase.' });
    if (
      new Set(values).size !== values.length ||
      check.all.some((s) => check.none.some((t) => clean(s).includes(clean(t))))
    )
      ctx.addIssue({ code: 'custom', message: 'Use unique, non-conflicting phrases.' });
  });
export type Check = z.infer<typeof checkSchema>;
export const taskSchema = z.strictObject({
  id: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,39}$/, 'Use a lowercase ID with letters, numbers and hyphens.'),
  title: line(90),
  input: required(4000),
  rationale: message(600),
  critical: z.boolean(),
  check: checkSchema,
});
export type Task = z.infer<typeof taskSchema>;
export const agentSchema = z.strictObject({
  name: label,
  model: z
    .string()
    .regex(/^[A-Za-z0-9][a-zA-Z0-9_:./-]{0,126}$/)
    .refine((v) => !v.includes('..') && !v.includes('//'), 'Use a configured model ID.'),
  skill: message(4500),
  memory: message(1400),
  tools: z.enum(['none', 'todo']),
});
export type Config = z.infer<typeof agentSchema>;
export function changedFactors(a: Config, b: Config) {
  return (['model', 'skill', 'memory', 'tools'] as const).filter((k) => a[k] !== b[k]);
}
export const specSchema = z
  .strictObject({
    name: line(96),
    instructions: required(3500),
    tasks: z.array(taskSchema).min(1).max(50),
    baseline: agentSchema,
    candidate: agentSchema,
    repeats: z.number().int().min(1).max(5),
  })
  .superRefine((s, ctx) => {
    const add = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    if (s.baseline.name.toLowerCase() === s.candidate.name.toLowerCase())
      add(['candidate', 'name'], 'Choose two distinct labels.');
    if (!changedFactors(s.baseline, s.candidate).length)
      add(['candidate'], 'Change one configuration setting. Names alone do not affect the agent.');
    const seenIds = new Set<string>(),
      seenInputs = new Set<string>();
    s.tasks.forEach((t, i) => {
      if (seenIds.has(t.id)) add(['tasks', i, 'id'], 'Duplicate task ID.');
      if (seenInputs.has(t.input))
        add(['tasks', i, 'input'], 'Identical input. Use repeats for repeated measurements.');
      seenInputs.add(t.input);
      seenIds.add(t.id);
    });
    if (s.tasks.length * s.repeats * 2 > MAX_CELLS)
      add(['repeats'], `Use at most ${MAX_CELLS} runs per experiment.`);
  });
export type Spec = z.infer<typeof specSchema>;
export const startSchema = z
  .strictObject({
    mode: z.enum(['live', 'rescore']),
    spec: specSchema,
    sourceId: z.string().uuid().optional(),
  })
  .refine(
    (x) => (x.mode === 'rescore' ? Boolean(x.sourceId) : !x.sourceId),
    'Only rescoring needs a source.',
  );
export type RequestSpec = z.infer<typeof startSchema>;
export interface RuleResult {
  name: string;
  passed: boolean;
  expected: string;
  observed: string;
}
export interface Score {
  pass: boolean;
  checks: RuleResult[];
}
export interface Usage {
  input: number;
  output: number;
  cached: number | null;
}
export interface Step {
  turn: number;
  elapsedMs: number;
  requestHash: string;
  systemHash: string;
  skillLoaded: boolean;
  memoryLoaded: boolean;
  tools: string[];
  finish: string;
  calls: { name: string; arguments: string }[];
  observations: string[];
  usage: Usage | null;
}
export interface Trace {
  session: string;
  promptHash: string;
  model: string;
  steps: Step[];
  usage: Usage | null;
}
export interface Failure {
  kind:
    | 'cancelled'
    | 'timeout'
    | 'interrupted'
    | 'engine'
    | 'provider'
    | 'invalid'
    | 'unavailable'
    | 'budget';
  message: string;
}
export type Status = 'queued' | 'running' | 'complete' | 'cancelled' | 'incomplete';
export interface Cell {
  taskId: string;
  side: Side;
  repeat: number;
  ordinal: number;
  state: 'queued' | 'running' | 'complete' | 'error' | 'cancelled';
  startedAt: string | null;
  latencyMs: number | null;
  answer: string | null;
  score: Score | null;
  trace: Trace | null;
  error: Failure | null;
}
export interface ModelRate {
  id: string;
  context: number;
  inputPerMillion: number | null;
  outputPerMillion: number | null;
  revision: string;
}
export interface Runtime {
  engine: string;
  endpoint: string;
  models: ModelRate[];
  temperature: number;
  maxTokens: number;
  maxCalls: number;
  timeoutMs: number;
  protocol: typeof PROTOCOL;
  grader: typeof CHECK_VERSION;
}
export interface Experiment {
  id: string;
  mode: 'live' | 'rescore';
  sourceId: string | null;
  createdAt: string;
  endedAt: string | null;
  status: Status;
  spec: Spec;
  specHash: string;
  runtime: Runtime;
  cells: Cell[];
  /** When an operator continued this experiment after it stopped. */
  resumedAt?: string[];
  /** Fees of failed runs that a resume replaced, so the spending limit still counts them. */
  replacedUsd?: number;
  /** Runs a resume repeated after an error that may be the agent's own fault, such as a timeout. */
  replaced?: Record<Side, number>;
}
/**
 * Runs that a resume may start again. A graded answer is never replaced, and
 * neither is an invalid reply, because that is how the model behaved.
 */
export function unfinishedCells(run: Experiment) {
  if (run.mode !== 'live' || !['incomplete', 'cancelled'].includes(run.status)) return [];
  // One invalid reply already withholds the verdict, so more runs would only cost money.
  if (run.cells.some((c) => c.error?.kind === 'invalid')) return [];
  return run.cells.filter((c) => c.state !== 'complete');
}
export interface ListEntry {
  id: string;
  name: string;
  createdAt: string;
  mode: Experiment['mode'];
  status: Status;
  total: number;
  finished: number;
  tasks: number;
  sample: boolean;
  delta: number | null;
  /** Null until every pair is complete. */
  summary: Summary | null;
  /** What the runs used so far. Null for a rescored copy, which makes no model calls. */
  telemetry: Telemetry | null;
}
export interface Telemetry {
  baseline: SideTelemetry;
  candidate: SideTelemetry;
  /** Estimated model fees in USD, including runs a resume replaced. Null if a model has no price. */
  fee: number | null;
}
export interface SideTelemetry {
  model: string;
  /** Runs that were started, including failed ones. */
  runs: number;
  calls: number;
  input: number;
  output: number;
  /** Total milliseconds of these runs. */
  elapsed: number;
  fee: number | null;
}
export interface Summary {
  factors: ReturnType<typeof changedFactors>;
  baseline: { name: string; model: string; rate: number };
  candidate: { name: string; model: string; rate: number };
  interval: [number, number] | null;
  p: number;
  verdict: 'better' | 'worse' | 'tie' | 'inconclusive';
  gains: number;
  losses: number;
  /** Median milliseconds per run. */
  time: { baseline: number; candidate: number } | null;
  /** Estimated model fees for both agents, in USD. */
  fee: number | null;
  /** Critical tasks that failed at least once, before and after the change. */
  criticalBefore: number;
  critical: number;
  criticalTotal: number;
}
export interface Health {
  ready: boolean;
  reason: string;
  enabledModels: string[];
  runtime: Runtime;
  /** Model fees allowed per experiment in USD. Null means no limit. */
  budgetUsd: number | null;
}
/** The result of asking one connected model for a very short reply. */
export interface ModelCheck {
  model: string;
  ok: boolean;
  ms: number;
  checkedAt: string;
  /** One plain reason when the model did not answer. */
  problem: string | null;
}
export interface Library {
  sample: Spec;
  experiments: ListEntry[];
  health: Health;
}
export function makePrompt(spec: Pick<Spec, 'instructions'>, task: Pick<Task, 'input'>) {
  // The IDs, user-facing labels, critical flags and reference answers never cross the model boundary.
  return [spec.instructions, '', 'INPUT', task.input].join('\n');
}
export function readableError(e: z.ZodError) {
  return e.issues
    .slice(0, 4)
    .map((i) => [i.path.join('.'), i.message])
    .map((parts) => parts.filter(Boolean).join(' · '))
    .join(' / ');
}
