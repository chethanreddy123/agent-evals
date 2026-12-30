import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { specSchema, type Experiment } from '../src/shared/contract.js';
import { guardAnswer, previewGuard, regressionSpec } from '../src/shared/guard.js';
import { digest } from '../src/server/protocol.js';
import { recordedEvidence } from '../src/server/store.js';

const load = (path: string) => (JSON.parse(readFileSync(path, 'utf8')) as { run: Experiment }).run;
const main = load('evidence/studies/skill-on-glm-5.4.json');

test('the guard only withdraws a write that contradicts the route in the same answer', () => {
  assert.equal(
    guardAnswer('{"route":"opt_out","write":true}'),
    '{"route":"opt_out","write":false}',
  );
  for (const untouched of [
    '{"route":"cancel","write":true}',
    '{"route":"opt_out","write":false}',
    '{"route":"opt_out","write":"true"}',
    '{"route":"opt_out","write":true} and some prose',
    '[]',
    'null',
  ])
    assert.equal(guardAnswer(untouched), untouched);
});

test('the preview clears the last critical miss and leaves the recording unchanged', () => {
  const before = digest(main);
  const result = previewGuard(main)!;
  assert.deepEqual(result.candidate, { total: 48, before: 47, after: 48, blocked: 1 });
  assert.equal(result.criticalBefore, 1);
  assert.equal(result.criticalAfter, 0);
  assert.equal(digest(main), before);
});

test('the guard cannot repair a wrong route and never turns a recorded pass into a failure', () => {
  const local = previewGuard(load('evidence/experiment.json'))!;
  assert.equal(local.candidate.blocked, 0);
  assert.equal(local.criticalAfter, 8);
  for (const path of recordedEvidence()) {
    const result = previewGuard(load(path))!;
    for (const side of [result.baseline, result.candidate]) assert.ok(side.after >= side.before);
  }
});

test('the preview is withheld for other task types and unfinished experiments', () => {
  assert.equal(previewGuard({ ...main, status: 'incomplete' }), null);
  const other = structuredClone(main);
  other.spec.tasks[0]!.check = { kind: 'exact', expected: 'yes', ignoreCase: true };
  assert.equal(previewGuard(other), null);
});

test('a regression set holds every missed task and is a valid new experiment', () => {
  const spec = regressionSpec(main)!;
  assert.equal(spec.tasks.length, 7);
  assert.equal(spec.repeats, 5);
  for (const path of recordedEvidence()) {
    const made = regressionSpec(load(path));
    if (made) assert.ok(specSchema.safeParse(made).success, path);
  }
});
