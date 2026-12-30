// Release check for a pipeline. Exit code 0 is clear, 1 is hold, 2 is no answer.
//   npm run gate -- --id <experiment>       checks a finished experiment
//   npm run gate -- <definition.json>       runs the definition first, then checks it
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import type { Experiment } from '../src/shared/contract.js';
import { releaseGate } from '../src/shared/analysis.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { id: { type: 'string' }, 'require-better': { type: 'boolean', default: false } },
});
const base = process.env.EVAL_URL ?? `http://127.0.0.1:${process.env.EVAL_PORT ?? 4321}`;
const secret = process.env.EVAL_PROXY_SECRET;
async function call(path: string, init: RequestInit = {}): Promise<Experiment> {
  const headers = new Headers(init.headers);
  if (secret) headers.set('X-Evals-Proxy-Secret', secret);
  const res = await fetch(`${base}/api/experiments${path}`, {
    ...init,
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw Error(`HTTP ${res.status} · ${await res.text()}`);
  return (await res.json()) as Experiment;
}
try {
  let run: Experiment;
  if (values.id) run = await call('/' + encodeURIComponent(values.id));
  else {
    if (!positionals[0]) throw Error('Give a definition file, or --id with an experiment.');
    const spec = JSON.parse(readFileSync(positionals[0], 'utf8')) as unknown;
    run = await call('', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': process.env.REQUEST_KEY ?? randomUUID(),
      },
      body: JSON.stringify({ mode: 'live', spec }),
    });
  }
  // A brief network problem must not lose track of an experiment that is being paid for.
  for (let misses = 0; run.status === 'queued' || run.status === 'running';) {
    await wait(2000);
    try {
      run = await call('/' + run.id);
      misses = 0;
    } catch (e) {
      if (++misses >= 5) throw e;
    }
  }
  const gate = releaseGate(run, values['require-better']);
  console.log(JSON.stringify({ experiment: run.id, name: run.spec.name, ...gate }, null, 2));
  if (run.status !== 'complete') process.exitCode = 2;
  else if (!gate.release) process.exitCode = 1;
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 2;
}
