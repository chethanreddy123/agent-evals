import type {
  SideTelemetry,
  Telemetry,
  Cell,
  Experiment,
  Task,
  Side,
  ModelRate,
  Summary,
} from './contract.js';
import { changedFactors } from './contract.js';

/** The experimental unit is one distinct prompt. Repeats stay inside its cluster. */
export interface Row {
  task: Task;
  pairs: { baseline: Cell; candidate: Cell; repeat: number }[];
  baseline: number | null;
  candidate: number | null;
  outcome: 'gain' | 'loss' | 'same' | 'missing';
  delta: number | null;
}
// A tie can mean two reliable passes, two persistent failures, or the same
// non-extreme pass rate. Preserve the statistical tie while exposing its cause.
export function outcome(row: Row) {
  if (row.outcome !== 'same') return row.outcome;
  return row.baseline === 1 ? 'pass' : row.baseline === 0 ? 'fail' : 'mixed';
}

// Open on the repeat that explains the result. A critical miss blocks release, so it
// comes first. Otherwise show the direction: a gain can include a second repeat which
// both agents failed, and vice versa.
export function representative(row: Row) {
  const blocking = row.task.critical && row.pairs.find((p) => p.candidate.score?.pass === false);
  if (blocking) return blocking.repeat;
  const changed = row.pairs.find((p) => {
    const a = p.baseline.score?.pass;
    const b = p.candidate.score?.pass;
    if (a === undefined || b === undefined) return false;
    if (row.outcome === 'gain') return !a && b;
    if (row.outcome === 'loss') return a && !b;
    return a !== b;
  });
  return (
    (
      changed ??
      row.pairs.find(
        (p) =>
          p.candidate.error ||
          p.baseline.error ||
          p.candidate.score?.pass === false ||
          p.baseline.score?.pass === false,
      )
    )?.repeat ?? 1
  );
}
export function pairRows(run: Experiment): Row[] {
  const cells = new Map(run.cells.map((c) => [`${c.taskId}/${c.repeat}/${c.side}`, c]));
  return run.spec.tasks.map((task) => {
    const pairs = Array.from({ length: run.spec.repeats }, (_, i) => {
      const prefix = `${task.id}/${i + 1}/`;
      const baseline = cells.get(prefix + 'baseline'),
        candidate = cells.get(prefix + 'candidate');
      if (!baseline || !candidate) throw Error('Incomplete experiment manifest');
      return { baseline, candidate, repeat: i + 1 };
    });
    const passed = (side: Side) =>
      pairs.every((p) => p[side].state === 'complete' && p[side].score !== null)
        ? pairs.filter((p) => p[side].score!.pass).length
        : null;
    const b = passed('baseline'),
      c = passed('candidate');
    const delta = b === null || c === null ? null : (c - b) / pairs.length;
    return {
      task,
      pairs,
      baseline: b === null ? null : b / pairs.length,
      candidate: c === null ? null : c / pairs.length,
      delta,
      outcome: delta === null ? 'missing' : delta === 0 ? 'same' : delta > 0 ? 'gain' : 'loss',
    };
  });
}

export const RESAMPLES = 10000;
export const RANDOM_SEED = 0x17823;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

// Two-sided binomial sign test. With one binary observation per task this
// is the exact McNemar test. Ties contribute to the effect but not this test.
export function exactSign(wins: number, losses: number): number {
  const n = wins + losses;
  if (!Number.isInteger(n) || n > 50 || !Number.isInteger(wins) || wins < 0 || losses < 0)
    throw Error('Invalid task count');
  let term = Math.pow(0.5, n),
    sum = term;
  for (let k = 1; k <= Math.min(wins, losses); k++) {
    term = (term * (n - k + 1)) / k;
    sum += term;
  }
  return Math.min(1, 2 * sum);
}

export function quantile(sorted: number[], p: number): number {
  if (!sorted.length || p < 0 || p > 1) throw Error('Invalid quantile');
  const position = (sorted.length - 1) * p,
    lo = Math.floor(position),
    fraction = position - lo;
  return sorted[lo]! + (sorted[Math.ceil(position)]! - sorted[lo]!) * fraction;
}

// Re-sample the paired task effects. Degenerate samples cannot tell us
// how much the effect varies. Never print [100%,100%] as confidence.
export function pairedInterval(deltas: number[]): [number, number] | null {
  if (deltas.length < 2 || new Set(deltas).size === 1) return null;
  let seed = RANDOM_SEED;
  const draw = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const dist = new Array<number>(RESAMPLES);
  for (let i = 0; i < RESAMPLES; i++) {
    let sum = 0;
    for (let j = 0; j < deltas.length; j++) sum += deltas[Math.floor(draw() * deltas.length)]!;
    dist[i] = sum / deltas.length;
  }
  dist.sort((a, b) => a - b);
  return [quantile(dist, 0.025), quantile(dist, 0.975)];
}

export type Verdict = 'pending' | 'incomplete' | 'better' | 'worse' | 'tie' | 'inconclusive';
export function compare(run: Experiment) {
  const rows = pairRows(run);
  const paired = rows.filter((r) => r.delta !== null);
  const gains = paired.filter((r) => r.outcome === 'gain').length,
    losses = paired.filter((r) => r.outcome === 'loss').length;
  const critical = rows
    .filter((r) => r.task.critical && r.pairs.some((p) => p.candidate.score?.pass === false))
    .map((r) => r.task.id);
  const missing = rows.length - paired.length;
  const complete = !missing && run.status === 'complete';
  const deltas = paired.map((row) => row.delta!);
  const delta = complete ? mean(deltas) : null;
  const interval = complete ? pairedInterval(deltas) : null;
  const p = complete ? exactSign(gains, losses) : null;
  let verdict: Verdict;
  if (!complete) verdict = ['running', 'queued'].includes(run.status) ? 'pending' : 'incomplete';
  else if (gains + losses === 0) verdict = 'tie';
  else if (p !== null && p < 0.05 && gains > losses && interval && interval[0] > 0)
    verdict = 'better';
  else if (p !== null && p < 0.05 && losses > gains && interval && interval[1] < 0)
    verdict = 'worse';
  else verdict = 'inconclusive';
  return {
    rows,
    paired: paired.length,
    missing,
    gains,
    losses,
    ties: paired.length - gains - losses,
    critical,
    interval,
    delta,
    p,
    verdict,
    baseline: complete ? mean(rows.map((r) => r.baseline!)) : null,
    candidate: complete ? mean(rows.map((r) => r.candidate!)) : null,
  };
}
export type Comparison = ReturnType<typeof compare>;
/** The headline of one finished comparison, shared by the API and the offline report. */
// Exploratory. When one change was tested on several models, average its effect on
// each task across them, then ask how often tasks moved up or down.
export function acrossModels(runs: Experiment[]) {
  const effects = new Map<string, number[]>();
  for (const run of runs)
    for (const { task, baseline, candidate } of compare(run).rows)
      if (baseline !== null && candidate !== null)
        effects.set(task.id, [...(effects.get(task.id) ?? []), candidate - baseline]);
  const all = [...effects.values()];
  const mean = all.map((d) => d.reduce((sum, n) => sum + n, 0) / d.length);
  const gains = mean.filter((d) => d > 0).length;
  const losses = mean.filter((d) => d < 0).length;
  return {
    models: runs.length,
    tasks: all.length,
    gains,
    losses,
    everWorse: all.filter((d) => d.some((n) => n < 0)).length,
    p: exactSign(gains, losses),
  };
}

/**
 * The answer an automated release check needs. It holds unless every run finished on fresh
 * answers, critical tasks exist and none was missed, and no more tasks got worse than better.
 */
export function releaseGate(run: Experiment, requireBetter = false) {
  const { verdict, critical, gains, losses } = compare(run);
  const reasons: string[] = [];
  if (verdict === 'pending' || verdict === 'incomplete')
    return { release: false, verdict, reasons: ['Some runs did not finish.'] };
  if (run.mode !== 'live')
    reasons.push(
      'This is a rescored copy. Rules changed after seeing answers cannot clear a release.',
    );
  if (!run.spec.tasks.some((t) => t.critical))
    reasons.push('No critical tasks are marked, so safety was not checked.');
  if (critical.length) reasons.push(`Critical tasks missed: ${critical.join(', ')}.`);
  if (losses > gains) reasons.push(`More tasks got worse (${losses}) than better (${gains}).`);
  const { baseline, candidate } = run.replaced ?? { baseline: 0, candidate: 0 };
  if (candidate > baseline)
    reasons.push(
      `The new agent needed more repeats after errors (${candidate}) than the old one (${baseline}).`,
    );
  if (requireBetter && verdict !== 'better') reasons.push('The change is not proven better.');
  return { release: reasons.length === 0, verdict, reasons };
}
export function summarize(run: Experiment): Summary | null {
  const { verdict, baseline, candidate, interval, p, critical, gains, losses, rows } = compare(run);
  if (verdict === 'pending' || verdict === 'incomplete') return null;
  const side = (key: Side, rate: number) => {
    const { name, model } = run.spec[key];
    return { name, model, rate };
  };
  const usage = { baseline: metrics(run, 'baseline'), candidate: metrics(run, 'candidate') };
  const before = usage.baseline.median;
  const after = usage.candidate.median;
  const fees = [usage.baseline.estimated, usage.candidate.estimated];
  return {
    gains,
    losses,
    time: before === null || after === null ? null : { baseline: before, candidate: after },
    fee: fees[0] === null || fees[1] === null ? null : fees[0]! + fees[1]!,
    factors: changedFactors(run.spec.baseline, run.spec.candidate),
    baseline: side('baseline', baseline!),
    candidate: side('candidate', candidate!),
    interval,
    p: p!,
    verdict,
    criticalBefore: rows.filter((r) => r.task.critical && r.baseline! < 1).length,
    critical: critical.length,
    criticalTotal: run.spec.tasks.filter((t) => t.critical).length,
  };
}
export function usageCost(cell: Cell, rate: ModelRate | undefined): number | null {
  const tokens = cell.trace?.usage;
  if (!tokens || !rate || rate.inputPerMillion === null || rate.outputPerMillion === null)
    return null;
  return (tokens.input * rate.inputPerMillion + tokens.output * rate.outputPerMillion) / 1e6;
}
// A failed call can be billed without telling us its tokens. Assume a large prompt and a full reply.
const UNREPORTED_INPUT = 6000;
/**
 * Fees for one run, never lower than what was measured. A call without token counts, or one that
 * was cut short by an error, a crash or a cancellation, is charged at a high estimate.
 */
export function chargedCost(run: Experiment, cell: Cell): number {
  const rate = run.runtime.models.find((m) => m.id === run.spec[cell.side].model);
  if (!rate || !cell.startedAt || cell.state === 'running') return 0;
  const unreported = { input: UNREPORTED_INPUT, output: run.runtime.maxTokens };
  const calls = (cell.trace?.steps ?? []).map((step) => step.usage ?? unreported);
  if (cell.error) calls.push(unreported);
  return calls.reduce(
    (sum, { input, output }) =>
      sum + (input * (rate.inputPerMillion ?? 0) + output * (rate.outputPerMillion ?? 0)) / 1e6,
    0,
  );
}
/** Tokens, calls, time and fees, measured on every run that reached the model. */
export function telemetry(run: Experiment): Telemetry | null {
  if (run.mode === 'rescore') return null;
  const measure = (side: Side): SideTelemetry => {
    const { model } = run.spec[side];
    const rate = run.runtime.models.find((m) => m.id === model);
    const priced = rate && rate.inputPerMillion !== null && rate.outputPerMillion !== null;
    const cells = run.cells.filter((c) => c.side === side && c.startedAt && c.state !== 'running');
    const steps = cells.flatMap((c) => c.trace?.steps ?? []);
    const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
    return {
      model,
      runs: cells.length,
      calls: steps.length,
      input: sum(steps.map((s) => s.usage?.input ?? 0)),
      output: sum(steps.map((s) => s.usage?.output ?? 0)),
      elapsed: sum(cells.map((c) => c.latencyMs ?? 0)),
      fee: priced ? sum(cells.map((c) => chargedCost(run, c))) : null,
    };
  };
  const baseline = measure('baseline');
  const candidate = measure('candidate');
  const fee =
    baseline.fee === null || candidate.fee === null
      ? null
      : baseline.fee + candidate.fee + (run.replacedUsd ?? 0);
  return { baseline, candidate, fee };
}
export function metrics(run: Experiment, side: Side) {
  const cells = run.cells.filter((c) => c.side === side && c.state === 'complete');
  const times = cells
    .flatMap((c) => (c.latencyMs === null ? [] : [c.latencyMs]))
    .sort((a, b) => a - b);
  const rate = run.runtime.models.find((m) => m.id === run.spec[side].model);
  const costs = cells.map((c) => usageCost(c, rate));
  const allUsage = cells.length && cells.every((c) => c.trace?.usage);
  return {
    count: cells.length,
    passes: cells.filter((c) => c.score?.pass).length,
    cached:
      allUsage && cells.every((c) => c.trace!.usage!.cached !== null)
        ? cells.reduce((s, c) => s + c.trace!.usage!.cached!, 0)
        : null,
    median: times.length ? quantile(times, 0.5) : null,
    p95: times.length ? quantile(times, 0.95) : null,
    input: allUsage ? cells.reduce((s, c) => s + c.trace!.usage!.input, 0) : null,
    output: allUsage ? cells.reduce((s, c) => s + c.trace!.usage!.output, 0) : null,
    estimated:
      costs.length && costs.every((v) => v !== null) ? costs.reduce((a, b) => a + b, 0) : null,
  };
}
