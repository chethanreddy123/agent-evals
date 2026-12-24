// Calls the same public local API as the UI. Save an immutable copy for review.
import { randomUUID } from 'node:crypto';
import { writeFileSync, readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import type { Experiment } from '../src/shared/contract.js';

const path = process.argv[2] || 'sample/appointments.json';
const spec = JSON.parse(readFileSync(path, 'utf8'));
const key = process.env.REQUEST_KEY || randomUUID();
const port = Number(process.env.EVAL_PORT ?? 4321);
const api = `http://127.0.0.1:${port}/api/experiments`;
async function json<T>(suffix: string, init?: RequestInit): Promise<T> {
  const r = await fetch(api + suffix, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw Error(`HTTP ${r.status} · ${await r.text()}`);
  return (await r.json()) as T;
}
console.log('Request key', key);
let run = await json<Experiment>('', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
  body: JSON.stringify({ mode: 'live', spec }),
});
console.log('Experiment', run.id);
let count = 0;
while (true) {
  const finished = run.cells.filter((c) => !['queued', 'running'].includes(c.state));
  if (finished.length !== count) {
    count = finished.length;
    const last = finished.at(-1)!;
    console.log(
      count,
      '/',
      run.cells.length,
      last.taskId,
      last.side,
      last.state,
      last.error?.message ?? '',
    );
  }
  if (!['queued', 'running'].includes(run.status)) break;
  await wait(1300);
  run = await json<Experiment>('/' + run.id);
}
const file = process.argv[3] || `.local/${run.id}.json`;
writeFileSync(file, JSON.stringify(await json('/' + run.id + '/export'), null, 2) + '\n', {
  flag: 'wx',
  mode: 0o600,
});
console.log(run.status, file);
if (run.status !== 'complete') process.exitCode = 1;
