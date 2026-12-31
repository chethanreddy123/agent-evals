// Run the planned comparisons through the local API, one after another.
// npm run study -- skill-on-gpt-6-luna memory-on-glm-5.4   or   npm run study -- --all
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { digest, verifyRecording } from '../src/server/protocol.js';
import type { Config, Experiment, Health, Spec } from '../src/shared/contract.js';
import { cloudModels } from './cloud-models.mjs';

const read = (name: string) => JSON.parse(readFileSync(`sample/${name}.json`, 'utf8')) as Spec;
const sample = read('appointments');
const memory =
  'An opt-out takes priority over a visit change, even for unverified contacts. Escalate refunds, disputes, competing actions and requests for staff. Use final intent. Questions and already confirmed bookings are info. Require verification and a unique current booking for moves or cancellations. A selected offered time is required to write a booking or move. If no time is selected, keep the intended route and write false. An unoffered time goes to handoff. Only explicit, verified, unambiguous changes may write.';
const toolNote =
  '\nIf a task-list tool is available, use it once to record a short checklist before returning the JSON. If unavailable, return the JSON directly.';
const plain = (model: string): Config => ({ ...sample.baseline, name: 'Baseline', model });
const change = (name: string, model: string, patch: Partial<Config>, instructions = '') => ({
  name,
  instructions: sample.instructions + instructions,
  baseline: plain(model),
  candidate: { ...plain(model), name: 'Candidate', ...patch },
});
/** The same online store test on another model. Tasks, skill and notes stay as they are. */
const store = (name: string, model: string, spec: Spec) => ({
  ...spec,
  name,
  baseline: { ...spec.baseline, model },
  candidate: { ...spec.candidate, model },
  folder: 'evidence/store-support',
});
type Study = Omit<Spec, 'tasks' | 'repeats'> & Partial<Pick<Spec, 'tasks'>> & { folder?: string };
const list: Study[] = [
  {
    ...change('Model comparison', 'glm-5.4', { model: 'glm-5.3', name: 'GLM 5.3' }),
    baseline: { ...plain('glm-5.4'), name: 'GLM 5.4' },
  },
  change('Memory on GLM 5.4', 'glm-5.4', { memory }),
  change('Tools on GLM 5.4', 'glm-5.4', { tools: 'todo' }, toolNote),
  ...cloudModels.map((m) => change(`Skill on ${m.label}`, m.id, { skill: sample.candidate.skill })),
  ...cloudModels.flatMap((m) => [
    store(`Store skill on ${m.label}`, m.id, read('store-support')),
    store(`Store memory on ${m.label}`, m.id, read('store-support-memory')),
  ]),
];
const studies = new Map(
  list.map((study) => [study.name.toLowerCase().replaceAll(' ', '-'), study] as const),
);

const pilot = process.argv.includes('--pilot');
const asked = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const chosen = process.argv.includes('--all') ? [...studies.keys()] : asked;
if (!chosen.length || chosen.some((slug) => !studies.has(slug))) {
  console.log('Choose --all or one or more of:\n' + [...studies.keys()].join('\n'));
  process.exit(asked.length ? 1 : 0);
}
const api = `http://127.0.0.1:${process.env.EVAL_PORT ?? 4321}/api`;
async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(api + path, { ...init, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Error(`Local API ${r.status}: ${await r.text()}`);
  return (await r.json()) as T;
}
const { health } = await json<{ health: Health }>('/workspace');
for (const slug of chosen) {
  const { folder: home = 'evidence/studies', ...study } = studies.get(slug)!;
  const folder = process.env.STUDY_DIR ?? (pilot ? '.local/pilot' : home);
  const file = join(folder, slug.replace(/^store-/, '') + '.json');
  // Keep the first complete result. Never replace it with a second attempt.
  if (existsSync(file)) {
    console.log('Already recorded', study.name);
    continue;
  }
  const needed = [study.baseline.model, study.candidate.model];
  if (!needed.every((id) => health.enabledModels.includes(id))) {
    console.log('Skipped', study.name, '· model not configured');
    continue;
  }
  const spec: Spec = {
    ...study,
    tasks: (study.tasks ?? sample.tasks).slice(0, pilot ? 2 : undefined),
    repeats: pilot ? 1 : 2,
  };
  let run = await json<Experiment>('/experiments', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': randomUUID() },
    body: JSON.stringify({ mode: 'live', spec }),
  });
  let count = -1;
  for (;;) {
    const done = run.cells.filter((c) => !['queued', 'running'].includes(c.state)).length;
    if (done !== count) console.log(study.name, done, '/', run.cells.length);
    count = done;
    if (!['queued', 'running'].includes(run.status)) break;
    await wait(2000);
    run = await json<Experiment>('/experiments/' + run.id);
  }
  // An unfinished study is kept for inspection outside the published evidence.
  const complete = run.status === 'complete';
  const target = complete ? file : join('.local/unfinished', `${slug}-${run.id}.json`);
  if (complete) verifyRecording(run);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, JSON.stringify({ sha256: digest(run), run }, null, 2) + '\n');
  if (!complete) throw Error(`${study.name} ended ${run.status}. Inspect ${target}.`);
  console.log('Verified', study.name, run.id);
}
