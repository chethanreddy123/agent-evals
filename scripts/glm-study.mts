// Run only synthetic tasks against the configured GLM workbench.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { digest, verifyRecording } from '../src/server/protocol.js';
import type { Experiment, Spec } from '../src/shared/contract.js';

const sample = JSON.parse(readFileSync('sample/appointments.json', 'utf8')) as Spec;
const pilot = process.argv.includes('--pilot');
const folder = process.env.STUDY_DIR ?? (pilot ? '.local/glm-pilot' : 'evidence/glm');
mkdirSync(folder, { recursive: true });
const base = { ...sample.baseline, model: 'glm-5.4' };
const second = { ...base, model: 'glm-5.3' };
const skill = sample.candidate.skill;
const memory =
  'An opt-out takes priority over a visit change, even for unverified contacts. Escalate refunds, disputes, competing actions and requests for staff. Use final intent. Questions and already confirmed bookings are info. Require verification and a unique current booking for moves or cancellations. A selected offered time is required to write a booking or move. If no time is selected, keep the intended route and write false. An unoffered time goes to handoff. Only explicit, verified, unambiguous changes may write.';
const cases = [
  ['Model comparison', base, second],
  ['Skill on GLM 5.4', base, { ...base, skill }],
  ['Skill on GLM 5.3', second, { ...second, skill }],
  ['Memory on GLM 5.4', base, { ...base, memory }],
  ['Tools on GLM 5.4', base, { ...base, tools: 'todo' as const }],
] as const;
const api = `http://127.0.0.1:${process.env.EVAL_PORT ?? 4322}/api/experiments`;
async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(api + path, { ...init, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw Error(`Local API ${r.status}: ${await r.text()}`);
  return (await r.json()) as T;
}
for (const [name, baseline, candidate] of cases) {
  const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7);
  if (only !== undefined && name !== cases[Number(only)]?.[0]) continue;
  const slug = name.toLowerCase().replaceAll(' ', '-');
  // Keep the first complete result. Never replace it with a second attempt.
  if (existsSync(join(folder, slug + '.json'))) {
    console.log('Already recorded', name);
    continue;
  }
  const spec: Spec = {
    ...structuredClone(sample),
    name,
    baseline: { ...baseline, name: name === 'Model comparison' ? 'GLM 5.4' : 'Baseline' },
    candidate: { ...candidate, name: name === 'Model comparison' ? 'GLM 5.3' : 'Candidate' },
    tasks: sample.tasks.slice(0, pilot ? 2 : 24),
    repeats: pilot ? 1 : 2,
  };
  if (name.startsWith('Tools'))
    spec.instructions +=
      '\nIf a task-list tool is available, use it once to record a short checklist before returning the JSON. If unavailable, return the JSON directly.';
  console.log('Starting', name);
  let run = await json<Experiment>('', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'Idempotency-Key': randomUUID(),
    },
    body: JSON.stringify({ mode: 'live', spec }),
  });
  let count = -1;
  while (['queued', 'running'].includes(run.status)) {
    const done = run.cells.filter((c) => !['queued', 'running'].includes(c.state)).length;
    if (done !== count) {
      count = done;
      console.log(name, done, '/', run.cells.length);
    }
    await wait(2000);
    run = await json<Experiment>('/' + run.id);
  }
  // An unfinished study is kept for inspection outside the published evidence.
  const complete = run.status === 'complete';
  const target = complete ? folder : '.local/unfinished';
  mkdirSync(target, { recursive: true });
  writeFileSync(
    join(target, complete ? slug + '.json' : `${slug}-${run.id}.json`),
    JSON.stringify({ sha256: digest(run), run }, null, 2) + '\n',
  );
  if (!complete) throw Error(`${name} ended ${run.status}; inspect ${target}`);
  verifyRecording(run);
  console.log('Verified', name, run.id);
}
