import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { CHECK_VERSION, PROTOCOL, makePrompt, sides, specSchema } from '../shared/contract.js';
import type { Cell, Experiment, Runtime, Spec, Task, Step, Usage } from '../shared/contract.js';
import { grade } from '../shared/score.js';

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (typeof v === 'object' && v !== null)
    return Object.fromEntries(
      Object.entries(v)
        .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
        .map(([k, value]) => [k, canonical(value)]),
    );
  return v;
}
export function digest(data: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(data)))
    .digest('hex');
}
export const now = () => new Date().toISOString();

export function plan(spec: Spec): Cell[] {
  const cells: Cell[] = [];
  for (let repeat = 1; repeat <= spec.repeats; repeat++) {
    for (const [i, task] of spec.tasks.entries()) {
      // AB / BA balances first-position effects. Never run all controls first.
      for (const side of (i + repeat) % 2 ? sides : [...sides].reverse()) {
        cells.push({
          taskId: task.id,
          side,
          repeat,
          ordinal: cells.length + 1,
          state: 'queued',
          startedAt: null,
          latencyMs: null,
          answer: null,
          score: null,
          error: null,
          trace: null,
        });
      }
    }
  }
  return cells;
}
export function newExperiment(spec: Spec, runtime: Runtime): Experiment {
  return {
    id: randomUUID(),
    mode: 'live',
    sourceId: null,
    createdAt: now(),
    endedAt: null,
    status: 'queued',
    spec,
    specHash: digest(spec),
    runtime,
    cells: plan(spec),
  };
}

function taskById(spec: Spec, id: string): Task {
  const task = spec.tasks.find((t) => t.id === id);
  if (!task) throw Error('Invalid task manifest');
  return task;
}

function generationFields(s: Spec) {
  const config = ({ model, skill, memory, tools }: Spec['candidate']) => ({
    model,
    skill,
    memory,
    tools,
  });
  return {
    instructions: s.instructions,
    repeats: s.repeats,
    baseline: config(s.baseline),
    candidate: config(s.candidate),
    tasks: s.tasks.map(({ id, input }) => ({ id, input })),
  };
}
export function rescore(source: Experiment, spec: Spec): Experiment {
  if (source.status !== 'complete' || source.mode !== 'live')
    throw Error('Choose a complete live experiment as the source.');
  if (!isDeepStrictEqual(generationFields(source.spec), generationFields(spec)))
    throw Error(
      'Rescoring can only change labels, checks or critical flags. Use a live run for new inputs or agents.',
    );
  const at = now();
  const cells = source.cells.map((c) => ({
    ...c,
    score: grade(taskById(spec, c.taskId).check, c.answer!),
  }));
  return {
    ...source,
    id: randomUUID(),
    sourceId: source.id,
    mode: 'rescore',
    createdAt: at,
    endedAt: at,
    spec,
    specHash: digest(spec),
    cells,
  };
}

export function totalUsage(steps: Step[]): Usage | null {
  if (!steps.length || steps.some((s) => !s.usage)) return null;
  const sum = (field: keyof Usage) => steps.reduce((n, s) => n + (s.usage![field] ?? 0), 0);
  return {
    input: sum('input'),
    output: sum('output'),
    cached: steps.every((s) => s.usage!.cached !== null) ? sum('cached') : null,
  };
}
// Executed on import and by the offline verification command.
export function verifyRecording(run: Experiment) {
  const spec = specSchema.parse(run.spec);
  if (
    run.mode !== 'live' ||
    run.sourceId !== null ||
    run.status !== 'complete' ||
    run.specHash !== digest(spec) ||
    run.runtime.protocol !== PROTOCOL ||
    run.runtime.grader !== CHECK_VERSION ||
    run.runtime.temperature !== 0 ||
    !Number.isInteger(run.runtime.maxTokens) ||
    run.runtime.maxTokens < 256 ||
    run.runtime.maxTokens > 8192 ||
    run.runtime.maxCalls !== 3 ||
    !run.endedAt ||
    !(Date.parse(run.endedAt) >= Date.parse(run.createdAt)) ||
    !sides.every((side) => run.runtime.models.some((m) => m.id === spec[side].model))
  )
    throw Error('Bad recording metadata');
  const expected = plan(spec);
  const sessions = new Set<string>();
  if (expected.length !== run.cells.length) throw Error('Missing results');
  for (const [i, c] of run.cells.entries()) {
    const target = expected[i]!;
    const task = taskById(spec, c.taskId),
      cfg = spec[c.side],
      trace = c.trace;
    if (
      c.state !== 'complete' ||
      c.error ||
      typeof c.answer !== 'string' ||
      !c.answer.trim() ||
      c.latencyMs === null ||
      !Number.isSafeInteger(c.latencyMs) ||
      c.latencyMs < 0 ||
      !c.startedAt ||
      !(
        Date.parse(c.startedAt) >= Date.parse(run.createdAt) &&
        Date.parse(c.startedAt) <= Date.parse(run.endedAt)
      ) ||
      target.ordinal !== c.ordinal ||
      target.taskId !== c.taskId ||
      target.repeat !== c.repeat ||
      target.side !== c.side ||
      !isDeepStrictEqual(grade(task.check, c.answer), c.score)
    )
      throw Error(`Invalid score or pair at ${i + 1}`);
    if (
      !trace?.session ||
      sessions.has(trace.session) ||
      trace.promptHash !== digest(makePrompt(spec, task)) ||
      trace.model !== cfg.model ||
      !trace.steps.length ||
      trace.steps.length > run.runtime.maxCalls
    )
      throw Error(`Invalid trace at ${i + 1}`);
    sessions.add(trace.session);
    for (const [j, step] of trace.steps.entries()) {
      if (
        step.turn !== j + 1 ||
        !Number.isSafeInteger(step.elapsedMs) ||
        step.elapsedMs < 0 ||
        (step.usage !== null &&
          (![step.usage.input, step.usage.output, step.usage.cached ?? 0].every(
            (n) => Number.isSafeInteger(n) && n >= 0,
          ) ||
            (step.usage.cached ?? 0) > step.usage.input)) ||
        (j === trace.steps.length - 1
          ? step.finish !== 'stop' || step.calls.length !== 0
          : cfg.tools !== 'todo' ||
            step.calls.length !== 1 ||
            step.calls[0]?.name !== 'todo_list') ||
        step.observations.length !== (j === 0 ? 0 : 1) ||
        step.skillLoaded !== Boolean(cfg.skill) ||
        step.memoryLoaded !== Boolean(cfg.memory) ||
        !isDeepStrictEqual(step.tools, cfg.tools === 'none' ? [] : ['todo_list']) ||
        ![step.requestHash, step.systemHash].every((s) => /^[a-f0-9]{64}$/.test(s))
      )
        throw Error(`Invalid capabilities at ${i + 1}`);
    }
    if (!isDeepStrictEqual(totalUsage(trace.steps), trace.usage))
      throw Error('Token totals do not agree');
  }
  return true;
}
