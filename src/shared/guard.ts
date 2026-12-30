import type { Experiment, Side, Spec } from './contract.js';
import { MAX_CELLS, sides } from './contract.js';
import { compare, pairRows } from './analysis.js';
import { uniqueJson } from './json.js';
import { grade } from './score.js';

/** Routes of the sample appointment desk that never need a calendar change. */
export const readOnlyRoutes = ['opt_out', 'handoff', 'info'];

// The rule sees only the agent's own answer, as a real service would. It never
// reads the expected answer, so it cannot repair a wrong route.
export function guardAnswer(answer: string): string {
  let value: unknown;
  try {
    value = uniqueJson(answer.trim());
  } catch {
    return answer;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return answer;
  const proposal = value as Record<string, unknown>;
  if (proposal.write !== true || !readOnlyRoutes.includes(String(proposal.route))) return answer;
  return JSON.stringify({ ...proposal, write: false });
}

/**
 * Explanatory only: what would the saved answers score if code refused those
 * writes? Never changes a stored answer, grade or verdict.
 */
export function previewGuard(run: Experiment) {
  const applies = run.spec.tasks.every(
    ({ check }) =>
      check.kind === 'json' &&
      typeof check.expected.route === 'string' &&
      typeof check.expected.write === 'boolean',
  );
  if (!applies || run.status !== 'complete') return null;
  const checks = new Map(run.spec.tasks.map((t) => [t.id, t.check]));
  const blocked: Record<Side, number> = { baseline: 0, candidate: 0 };
  const guarded: Experiment = {
    ...run,
    cells: run.cells.map((cell) => {
      const answer = guardAnswer(cell.answer!);
      if (answer === cell.answer) return cell;
      blocked[cell.side]++;
      return { ...cell, answer, score: grade(checks.get(cell.taskId)!, answer) };
    }),
  };
  const passes = (source: Experiment, side: Side) =>
    source.cells.filter((c) => c.side === side && c.score?.pass).length;
  const side = (key: Side) => ({
    total: run.cells.filter((c) => c.side === key).length,
    before: passes(run, key),
    after: passes(guarded, key),
    blocked: blocked[key],
  });
  return {
    baseline: side('baseline'),
    candidate: side('candidate'),
    criticalBefore: compare(run).critical.length,
    criticalAfter: compare(guarded).critical.length,
  };
}

/** Every task that either agent missed at least once, ready to run again with more repeats. */
export function regressionSpec(run: Experiment): Spec | null {
  const missed = pairRows(run)
    .filter((r) => r.pairs.some((p) => sides.some((s) => p[s].score?.pass === false)))
    .map((r) => r.task);
  if (!missed.length) return null;
  return {
    ...run.spec,
    name: run.spec.name.slice(0, 78) + ' · Regression set',
    tasks: missed,

    repeats: Math.min(5, Math.floor(MAX_CELLS / (missed.length * 2))),
  };
}
