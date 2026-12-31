// A result in plain words. It restates the verdict and never adds to it.
import type { Config, Experiment } from '../shared/contract.js';
import { changedFactors } from '../shared/contract.js';
import type { Comparison } from '../shared/analysis.js';
import { metrics } from '../shared/analysis.js';
import { modelName } from './models.js';

const extras = { skill: 'skill', memory: 'memory', tools: 'task list tool' };
const has = (agent: Config, key: keyof typeof extras) =>
  Boolean(agent[key]) && agent[key] !== 'none';
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** What an agent had, such as "GLM 5.4 + skill". */
export function setup(agent: Config, before?: Config) {
  const parts = (['skill', 'memory', 'tools'] as const)
    .filter((key) => has(agent, key))
    // Both agents can have a skill with different text.
    .map((key) =>
      before && has(before, key) && before[key] !== agent[key]
        ? 'changed ' + extras[key]
        : extras[key],
    );
  return [modelName(agent.model), ...parts].join(' + ');
}

function change({ baseline, candidate }: Experiment['spec']) {
  const changed = changedFactors(baseline, candidate);
  const [key] = changed;
  if (changed.length !== 1 || !key) return `After changing the ${changed.join(' and ')}`;
  if (key === 'model')
    return `With ${modelName(candidate.model)} instead of ${modelName(baseline.model)}`;
  const the = key === 'memory' ? '' : 'the ';
  if (!has(candidate, key)) return `Without ${the}${extras[key]}`;
  return `With ${the}${has(baseline, key) ? 'changed ' : ''}${extras[key]}`;
}

/** What changed, what happened, how sure we are and what to do. */
export function story(run: Experiment, stats: Comparison): string {
  const { verdict } = stats;
  if (verdict === 'pending')
    return `No result yet. It appears when all ${run.cells.length} runs finish.`;
  if (verdict === 'incomplete')
    return run.status === 'cancelled'
      ? 'No result. This experiment was cancelled, so the two agents cannot be compared.'
      : 'No result. Not every run was graded, so the two agents cannot be compared.';

  const before = metrics(run, 'baseline').passes;
  const { passes: after, count: runs } = metrics(run, 'candidate');
  const happened =
    `${change(run.spec)}, the agent passed ${after} of ${count(runs, 'run')}` +
    (after === before ? ', the same as before.' : ` instead of ${before}.`);

  const sure = {
    better: 'That is unlikely to be luck.',
    worse: 'That drop is unlikely to be luck.',
    tie: 'No task result changed, but that does not prove the two are equal.',
    inconclusive:
      after === before
        ? 'Some tasks got better and others got worse, so nothing is proven yet.'
        : 'That could be luck, so nothing is proven yet.',
  }[verdict];
  return [happened, sure, ...advice(run, stats, verdict)].join(' ');
}

function advice(
  run: Experiment,
  { rows, critical }: Comparison,
  verdict: 'better' | 'worse' | 'tie' | 'inconclusive',
) {
  if (critical.length) {
    const missed = rows.filter((r) => critical.includes(r.task.id));
    const still = missed.every((r) => r.baseline !== null && r.baseline < 1) ? 'still ' : '';
    return [
      `Hold the release: ${count(critical.length, 'critical task')} ${still}${critical.length === 1 ? 'fails' : 'fail'}.`,
    ];
  }
  if (verdict === 'worse') return ['Do not release it.'];
  const safety = rows.some((r) => r.task.critical)
    ? 'No critical task failed.'
    : 'No critical tasks are marked, so safety was not checked.';
  // Rules edited after seeing the answers cannot clear a release.
  if (run.mode === 'rescore') return [safety, 'Use this to explore, not to release.'];
  return {
    better: [safety, 'Test it on new tasks before you release it.'],
    tie: ['Nothing here shows that the change helps.'],
    inconclusive: [safety, 'Get more evidence before you release it.'],
  }[verdict];
}
