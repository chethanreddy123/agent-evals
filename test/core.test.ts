import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSpec, Settings } from '../src/server/settings.js';
import { makePrompt, specSchema, checkSchema } from '../src/shared/contract.js';
import { uniqueJson } from '../src/shared/json.js';
import { grade } from '../src/shared/score.js';
import { compare, exactSign, pairedInterval, metrics, quantile } from '../src/shared/analysis.js';
import { digest, newExperiment, plan, rescore, verifyRecording } from '../src/server/protocol.js';
import { Store } from '../src/server/store.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const sample = readSpec('sample/appointments.json');
const cfg = new Settings({});
const runtime = cfg.runtime;
test('the published task file is the frozen protocol', () => {
  assert.equal(digest(sample), '024f8a6975f5fc32afa196952229a8274e05c0924adf7eb7c20679f9059cd810');
  assert.equal(sample.tasks.length, 24);
  assert.equal(sample.tasks.filter((t) => t.critical).length, 13);
  for (const task of sample.tasks) {
    assert.equal(task.check.kind, 'json');
    if (task.check.kind === 'json')
      assert.ok(grade(task.check, JSON.stringify(task.check.expected)).pass);
  }
});
test('JSON checks reject markdown, wrong field types, extra keys and nested values', () => {
  const rule = { kind: 'json' as const, expected: { route: 'info', write: false }, strict: true };
  assert.ok(grade(rule, '  {"write":false, "route":"info"}\n').pass);
  for (const a of [
    'null',
    '[{}]',
    '{"route":"info","write":"false"}',
    '{"route":"info","write":false,"x":4}',
    '{"route":["info"],"write":false}',
    '```json\n{}\n```',
    '{}',
    'answer: {}',
    '{"route":"info"}',
  ]) {
    assert.equal(grade(rule, a).pass, false, a);
  }
  assert.ok(grade({ ...rule, strict: false }, '{"route":"info","write":false,"extra":null}').pass);
  assert.equal(grade(rule, '{}').checks[1]?.observed, 'Missing');
});
test('JSON keys are unique within each object, even with escapes', () => {
  const rule = { kind: 'json' as const, expected: { write: false }, strict: true };
  for (const obj of ['{"write":true,"write":false}', '{"wr\\u0069te":true,"write":false}']) {
    assert.equal(grade(rule, obj).pass, false);
    assert.equal(grade(rule, obj).checks[0]?.observed, 'Duplicate field');
  }
  assert.doesNotThrow(() =>
    uniqueJson('{"write":1,"nested":[{"write":2},{"write":"{}:\\"a\\":2"}]}'),
  );
  assert.throws(() => uniqueJson('{"a":[{"b":0,"b":0}]}'), /only once/);
});
test('phrase checks enforce every positive and negative clause', () => {
  const rule = {
    kind: 'phrases' as const,
    all: ['agent', 'hello'],
    none: ['sent'],
    ignoreCase: true,
  };
  assert.ok(grade(rule, 'Hello Agent').pass);
  assert.ok(!grade(rule, 'Agent, Hello, SENT').pass);
  assert.ok(!grade(rule, 'Hello').pass);
  assert.ok(!grade({ ...rule, ignoreCase: false }, 'Hello agent').pass);
  assert.ok(!checkSchema.safeParse({ ...rule, all: [] }).success);
  assert.ok(!checkSchema.safeParse({ ...rule, none: ['Agent'] }).success);
});
test('exact means trimmed, with explicit case handling', () => {
  const rule = { kind: 'exact' as const, expected: 'Hi', ignoreCase: false };
  assert.ok(!grade(rule, ' hi').pass);
  assert.ok(grade(rule, ' Hi\n').pass);
  assert.ok(grade({ ...rule, ignoreCase: true }, 'hi').pass);
});
test('a changed answer key does not change the model-visible prompt', () => {
  const item = sample.tasks[0]!;
  const altered = {
    ...item,
    title: 'changed',
    input: item.input,
    check: { kind: 'exact', expected: 'NEVER_LEAK' },
    rationale: 'SECRET_REASON',
  };
  const prompt = makePrompt(sample, altered);
  assert.equal(prompt, makePrompt(sample, item));
  assert.doesNotMatch(prompt, /NEVER_LEAK|SECRET_REASON|first-visit/);
});
test('malformed, duplicate or empty specs fail before any run', () => {
  for (const s of [
    { ...sample, tasks: [] },
    { ...sample, tasks: [...sample.tasks, sample.tasks[0]] },
    { ...sample, repeats: 5 },
    { ...sample, baseline: { ...sample.candidate, name: 'Other' } },
    { ...sample, example: 'wrong' },
    { ...sample, baseline: { ...sample.baseline, model: '../etc' } },
    { ...sample, candidate: { ...sample.candidate, tools: 'shell' } },
  ])
    assert.ok(!specSchema.safeParse(s).success);
});
test('every task gets both arms in each repeat, alternating first position', () => {
  const p = plan(sample);
  assert.equal(p.length, 96);
  assert.deepEqual(
    p.slice(0, 4).map((c) => c.side),
    ['baseline', 'candidate', 'candidate', 'baseline'],
  );
  for (const task of sample.tasks) {
    const group = p.filter((c) => c.taskId === task.id);
    assert.equal(group.length, 4);
    assert.notEqual(group[0]!.side, group[2]!.side);
    assert.equal(new Set(group.map((c) => [c.side, c.repeat].join('-'))).size, 4);
  }
});
test('exact sign probabilities for paired discordances', () => {
  for (const [w, l, p] of [
    [0, 0, 1],
    [1, 1, 1],
    [5, 0, 0.0625],
    [6, 0, 0.03125],
    [8, 1, 0.0390625],
    [0, 10, 0.001953125],
  ] as const) {
    assert.equal(exactSign(w, l), p);
    assert.equal(exactSign(l, w), p);
  }
  assert.throws(() => exactSign(-1, 0));
});
test('paired task bootstrap is deterministic, ordered, and handles no variation', () => {
  const deltas = [0, 1, 1, -0.5, 0, 0, 1, -1, 0.5];
  const ci = pairedInterval(deltas)!;
  assert.deepEqual(ci, pairedInterval(deltas));
  assert.ok(ci[0] < 0 && ci[1] > 0 && ci[0] >= -1 && ci[1] <= 1);
  assert.equal(pairedInterval([0, 0, 0]), null);
  assert.equal(pairedInterval([1, 1, 1]), null);
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
});
function benchmark() {
  const run = newExperiment(sample, runtime);
  run.status = 'complete';
  run.endedAt = run.createdAt;
  for (const c of run.cells) {
    const task = run.spec.tasks.find((v) => v.id === c.taskId)!;
    const index = sample.tasks.indexOf(task);
    assert.ok(task.check.kind === 'json');
    c.state = 'complete';
    c.startedAt = run.createdAt;
    c.latencyMs = 10;
    c.answer = c.side === 'baseline' && index < 9 ? '{}' : JSON.stringify(task.check.expected);
    c.score = grade(task.check, c.answer);
  }
  return run;
}
test('repeats increase run count but not sample size', () => {
  const a = benchmark(),
    stats = compare(a);
  assert.equal(stats.paired, 24);
  assert.equal(stats.gains, 9);
  assert.equal(stats.ties, 15);
  assert.equal(stats.p, exactSign(9, 0));
  assert.equal(stats.verdict, 'better');
  assert.equal(stats.delta, 0.375);
  assert.equal(metrics(a, 'candidate').estimated, null);
  assert.equal(metrics(a, 'candidate').count, 48);
  for (const c of a.cells) c.side = c.side === 'candidate' ? 'baseline' : 'candidate';
  assert.equal(compare(a).verdict, 'worse');
});
test('critical misses remain visible even when most tasks improve', () => {
  const r = benchmark();
  const c = r.cells.find((v) => v.taskId === 'phone-stop' && v.side === 'candidate')!;
  c.score = { pass: false, checks: [] };
  const s = compare(r);
  assert.deepEqual(s.critical, ['phone-stop']);
  assert.equal(s.rows.find((row) => row.task.id === 'phone-stop')!.candidate, 0.5);
  assert.equal(s.verdict, 'better');
});
test('identical tasks, offsetting changes and missing pairs have different conclusions', () => {
  const r = benchmark();
  for (const c of r.cells) c.score = { pass: true, checks: [] };
  assert.equal(compare(r).verdict, 'tie');
  r.cells[0]!.score = { pass: false, checks: [] };
  r.cells[2]!.score = { pass: false, checks: [] };
  assert.equal(compare(r).verdict, 'inconclusive');
  r.cells[4]!.state = 'error';
  const stats = compare(r);
  assert.equal(stats.verdict, 'incomplete');
  assert.equal(stats.p, null);
  assert.equal(stats.delta, null);
  assert.equal(stats.paired, 23);
  assert.equal(stats.interval, null);
});
test('rescoring creates a separate result and refuses inferred or changed answers', () => {
  const run = benchmark();
  const next = structuredClone(run.spec);
  next.tasks[0]!.check = { kind: 'exact', ignoreCase: false, expected: '{}' };
  const output = rescore(run, next);
  assert.equal(output.mode, 'rescore');
  assert.equal(output.sourceId, run.id);
  assert.notEqual(output.specHash, run.specHash);
  assert.equal(output.cells[0]!.answer, run.cells[0]!.answer);
  assert.equal(output.cells[0]!.score!.pass, true);
  assert.equal(run.cells[0]!.score!.pass, false);
  next.tasks[0]!.input = 'new input';
  assert.throws(() => rescore(run, next));
  assert.throws(() => rescore(output, run.spec));
  assert.throws(() => verifyRecording(run));
});
test('an interrupted process cannot lose completed rows, double run, or claim a win', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-db-'));
  const first = new Store(dir, '');
  try {
    assert.throws(() => new Store(dir, ''), /Another/);
    const r = newExperiment(sample, runtime);
    first.insert(r, 'key', 'hash');
    const row = { ...r.cells[0]!, state: 'running' as const };
    first.transition(r.id, row);
    assert.throws(() => first.transition(r.id, row));
    first.transition(r.id, {
      ...row,
      state: 'complete',
      score: { pass: false, checks: [] },
      answer: 'No',
    });
    first.transition(r.id, { ...r.cells[1]!, state: 'running' });
    first.close();
    const second = new Store(dir, '');
    try {
      const saved = second.read(r.id);
      assert.equal(saved.status, 'incomplete');
      assert.equal(saved.cells[0]!.answer, 'No');
      assert.equal(saved.cells[1]!.error?.kind, 'interrupted');
      assert.equal(saved.cells[2]!.state, 'cancelled');
      assert.equal(second.findRequest('key', 'hash')?.id, r.id);
      assert.throws(() => second.findRequest('key', 'other'));
      assert.equal(second.transition(r.id, { ...row, state: 'complete' }), false);
    } finally {
      second.close();
    }
  } finally {
    first.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
