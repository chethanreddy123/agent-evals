// Recheck recorded evidence. Without a path, every recording in evidence/ is checked.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { digest, verifyRecording } from '../src/server/protocol.js';
import { allEvidence, recordedEvidence } from '../src/server/store.js';
import { acrossModels, compare, metrics } from '../src/shared/analysis.js';
import type { Experiment } from '../src/shared/contract.js';

const asked = process.argv.slice(2);
const onlySkillChanged = ({ spec: { baseline, candidate } }: Experiment) =>
  baseline.skill !== candidate.skill &&
  baseline.model === candidate.model &&
  baseline.memory === candidate.memory &&
  baseline.tools === candidate.tools;
const percent = (n: number | null) => (n === null ? '—' : (n * 100).toFixed(1) + '%');
let runs = 0;
const skillRuns: Record<string, Experiment[]> = { 'Appointment desk': [], 'Online store': [] };
const desk = new Set(recordedEvidence());
const table = (asked.length ? asked : allEvidence()).map((path) => {
  const data = JSON.parse(readFileSync(path, 'utf8')) as { run: Experiment; sha256: string };
  assert.equal(digest(data.run), data.sha256, `Evidence digest does not match: ${path}`);
  // Regrades every stored answer and checks pairing, sessions, tokens and loaded settings.
  verifyRecording(data.run);
  const { rows, ...stats } = compare(data.run);
  const usage = [metrics(data.run, 'baseline'), metrics(data.run, 'candidate')];
  runs += data.run.cells.length;
  // Only comparisons on the same tasks can be added up.
  if (onlySkillChanged(data.run))
    skillRuns[desk.has(path) ? 'Appointment desk' : 'Online store']!.push(data.run);
  if (asked.length)
    console.log(
      JSON.stringify(
        {
          verified: data.run.id,
          sha256: data.sha256,
          pairs: rows.length,
          baselineUsage: usage[0],
          candidateUsage: usage[1],
          ...stats,
        },
        null,
        2,
      ),
    );
  const fees = usage.map((u) => u.estimated);
  return {
    comparison: data.run.spec.name,
    runs: data.run.cells.length,
    before: percent(stats.baseline),
    after: percent(stats.candidate),
    'better/worse': `${stats.gains}/${stats.losses}`,
    interval: stats.interval ? stats.interval.map(percent).join(' to ') : 'none',
    p: Number(stats.p?.toFixed(4)),
    verdict: stats.verdict,
    critical: stats.critical.length,
    'fees $': fees.includes(null) ? null : Number((fees[0]! + fees[1]!).toFixed(2)),
  };
});
console.table(table);
console.log(`Verified ${table.length} comparisons and ${runs} agent runs.`);
// The store plan fixed the average over five models before the OpenAI models were added.
const store = skillRuns['Online store']!;
const planned = store.filter((r) => !r.spec.baseline.model.startsWith('gpt-'));
const groups: [string, Experiment[]][] = [
  ['Appointment desk', skillRuns['Appointment desk']!],
  ['Online store, planned', planned],
  ['Online store, with OpenAI', planned.length < store.length ? store : []],
];
for (const [job, all] of groups) {
  if (asked.length || all.length < 2) continue;
  const { models, tasks, gains, losses, everWorse, p } = acrossModels(all);
  console.log(
    `${job}, exploratory: across ${models} models the skill improved ${gains} of ${tasks} tasks on average ` +
      `and made ${losses} worse (${everWorse} worse on any single model), sign test p = ${p.toPrecision(2)}.`,
  );
}
