import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Experiment } from '../src/shared/contract.js';
import { acrossModels, compare, metrics, outcome, representative } from '../src/shared/analysis.js';
import { diagnose, fieldChecks } from '../src/shared/diagnostics.js';
import { verifyRecording, digest } from '../src/server/protocol.js';
import { readSpec } from '../src/server/settings.js';
import { allEvidence, recordedEvidence } from '../src/server/store.js';

const data = JSON.parse(readFileSync('evidence/experiment.json', 'utf8')) as {
  sha256: string;
  run: Experiment;
};

test('the committed recording reproduces the published result from the original responses', () => {
  const { run, sha256 } = data;
  assert.equal(digest(run), sha256);
  assert.deepEqual(run.spec, readSpec('sample/appointments.json'));
  assert.ok(verifyRecording(run));
  const summary = compare(run);
  assert.equal(run.cells.length, 96);
  assert.equal(summary.paired, 24);
  assert.equal(metrics(run, 'baseline').passes, 26);
  assert.equal(metrics(run, 'candidate').passes, 32);
  assert.deepEqual([summary.gains, summary.losses, summary.ties], [3, 0, 21]);
  assert.equal(summary.delta, 0.125);
  assert.equal(summary.p, 0.25);
  assert.deepEqual(summary.interval, [0, 7 / 24]);
  assert.equal(summary.verdict, 'inconclusive');
  assert.equal(summary.critical.length, 8);
  for (const side of ['baseline', 'candidate']) {
    const turns = run.cells.filter((c) => c.side === side).map((c) => c.trace!.steps[0]!);
    assert.equal(new Set(turns.map((s) => s.systemHash)).size, 1);
    assert.equal(new Set(turns.map((s) => s.requestHash)).size, 24);
  }
});

test('the main result and every other recording reproduce from the original responses', () => {
  const runs = recordedEvidence().map((path) => {
    const recording = JSON.parse(readFileSync(path, 'utf8')) as typeof data;
    assert.equal(digest(recording.run), recording.sha256, path);
    assert.ok(verifyRecording(recording.run));
    assert.equal(recording.run.cells.length, 96, path);
    assert.deepEqual(recording.run.spec.tasks, data.run.spec.tasks, path);
    return recording.run;
  });
  assert.equal(new Set(runs.map((r) => r.id)).size, runs.length);
  const main = runs.find((r) => r.spec.name === 'Skill on GLM 5.4')!;
  const summary = compare(main);
  assert.equal(metrics(main, 'baseline').passes, 36);
  assert.equal(metrics(main, 'candidate').passes, 47);
  assert.deepEqual([summary.gains, summary.losses, summary.ties], [7, 0, 17]);
  assert.equal(summary.p, 2 / 2 ** 7);
  assert.equal(summary.verdict, 'better');
  assert.deepEqual(summary.critical, ['phone-stop']);
  // The inspector opens on the answer that blocks release, not on the improved repeat.
  const blocked = summary.rows.find((r) => r.task.id === 'phone-stop')!;
  const shown = blocked.pairs.find((p) => p.repeat === representative(blocked))!;
  assert.equal(shown.candidate.score!.pass, false);
  const skill = acrossModels(runs.filter((r) => /^Skill on|^Appointment/.test(r.spec.name)));
  assert.equal(skill.losses, 0);
  assert.equal(skill.p, 2 / 2 ** skill.gains);
});

test('the second job uses its own locked tasks and gives memory only facts', () => {
  const paths = allEvidence().filter((path) => !recordedEvidence().includes(path));
  assert.ok(paths.length >= 2);
  for (const path of paths) {
    const { run, sha256 } = JSON.parse(readFileSync(path, 'utf8')) as typeof data;
    assert.equal(digest(run), sha256, path);
    assert.ok(verifyRecording(run));
    assert.equal(run.cells.length, 96, path);
    assert.match(run.spec.name, /^Store /);
    // Only the name and the model may differ from the plan, and both agents use the same model.
    const testsMemory = run.spec.candidate.memory !== '';
    const plan = readSpec(`sample/store-support${testsMemory ? '-memory' : ''}.json`);
    const { model } = run.spec.baseline;
    const { baseline, candidate } = plan;
    assert.deepEqual(run.spec, {
      ...plan,
      name: run.spec.name,
      baseline: { ...baseline, model },
      candidate: { ...candidate, model },
    });
    if (!testsMemory) continue;
    // The rules are the same on both sides, so memory is the only difference.
    assert.equal(candidate.skill, baseline.skill);
    assert.equal(baseline.memory, '');
    for (const { side, trace } of run.cells)
      assert.ok(trace!.steps.every((step) => step.memoryLoaded === (side === 'candidate')));
  }
});

test('the short demo uses separate sessions and only the two stated examples', () => {
  const demo = JSON.parse(readFileSync('evidence/walkthrough.json', 'utf8')) as typeof data;
  assert.equal(digest(demo.run), demo.sha256);
  assert.ok(verifyRecording(demo.run));
  assert.deepEqual(demo.run.spec, readSpec('sample/quick-check.json'));
  assert.equal(demo.run.cells.length, 4);
  assert.notEqual(demo.run.id, data.run.id);
  const originalSessions = new Set(data.run.cells.map((c) => c.trace!.session));
  for (const cell of demo.run.cells) assert.ok(!originalSessions.has(cell.trace!.session));
  for (const task of demo.run.spec.tasks)
    assert.deepEqual(
      task,
      data.run.spec.tasks.find((t) => t.id === task.id),
    );
  assert.deepEqual(demo.run.spec.candidate, data.run.spec.candidate);
  assert.deepEqual(demo.run.spec.baseline, data.run.spec.baseline);
});

test('diagnostics count distinct tasks and distinguish a wrong field from a false approval', () => {
  const { rows } = compare(data.run);
  const findings = diagnose(rows);
  const unsafe = findings.find((item) => item.id === 'flip-write-false')!;
  assert.equal(unsafe.eligible, 19);
  assert.equal(unsafe.baseline.length, 10);
  assert.equal(unsafe.candidate.length, 7);
  assert.equal(new Set(unsafe.candidate.map((c) => c.taskId)).size, 7);
  assert.ok(!unsafe.candidate.some((c) => c.taskId === 'other-slot'));
  assert.equal(findings.find((item) => item.id === 'variation')!.candidate.length, 0);
  const adjusted = structuredClone(rows);
  const sample = adjusted[0]!.pairs[0]!.candidate;
  sample.score = {
    pass: false,
    checks: [{ name: 'JSON syntax', expected: 'JSON', observed: 'Invalid', passed: false }],
  };
  const changes = diagnose(adjusted);
  assert.equal(changes.find((item) => item.id === 'invalid')!.candidate.length, 1);
  assert.equal(changes.find((item) => item.id === 'variation')!.candidate.length, 1);
  assert.equal(changes.find((item) => item.id === 'flip-write-true')!.candidate.length, 0);
});

test('task outcomes and isolated checks count tasks and attempts separately', () => {
  const { rows } = compare(data.run);
  assert.deepEqual(
    ['pass', 'fail', 'gain', 'loss', 'mixed'].map(
      (k) => rows.filter((r) => outcome(r) === k).length,
    ),
    [13, 8, 3, 0, 0],
  );
  const fields = fieldChecks(rows);
  const route = fields.find((f) => f.field === 'route')!;
  const write = fields.find((f) => f.field === 'write')!;
  assert.deepEqual([route.baseline.total, route.baseline.full, route.baseline.alone], [48, 26, 30]);
  assert.deepEqual(
    route.baseline.hidden.map((c) => c.taskId),
    ['reschedule-open', 'choose-later'],
  );
  assert.equal(route.candidate.hidden.length, 0);
  assert.deepEqual(
    [write.candidate.total, write.candidate.full, write.candidate.alone],
    [48, 32, 34],
  );
  assert.deepEqual(
    write.candidate.hidden.map((c) => c.taskId),
    ['other-slot'],
  );
  assert.equal(digest(data.run), data.sha256);
});

test('the default repeat explains the direction of a change, including mixed ties', () => {
  const { rows } = compare(structuredClone(data.run));
  const row = rows.find((r) => r.outcome === 'gain')!;
  row.pairs[0]!.candidate.score!.pass = false;
  assert.equal(representative(row), 2);
  row.pairs[0]!.baseline.score!.pass = true;
  assert.equal(representative(row), 2);
  assert.equal(representative({ ...row, outcome: 'loss' }), 1);
  const tie = { ...row, outcome: 'same' as const, baseline: 0.5, candidate: 0.5, delta: 0 };
  assert.equal(outcome(tie), 'mixed');
  assert.equal(representative(tie), 1);
});

test('the verifier rejects a changed score, session, trace, usage or execution order', () => {
  const corruptions: ((run: Experiment) => void)[] = [
    (r) => {
      r.cells[0]!.answer = '{}';
    },
    (r) => {
      r.cells[0]!.trace!.session = r.cells[1]!.trace!.session;
    },
    (r) => {
      r.cells[1]!.trace!.steps[0]!.skillLoaded = false;
    },
    (r) => {
      r.cells[0]!.trace!.usage!.input++;
    },
    (r) => {
      r.cells[1]!.trace!.usage!.cached = null;
    },
    (r) => {
      r.cells[1]!.trace!.steps[0]!.finish = 'length';
    },
    (r) => {
      r.cells[0]!.startedAt = 'invalid';
    },
    (r) => {
      r.cells.reverse();
    },
    (r) => {
      r.cells.pop();
    },
  ];
  for (const alter of corruptions) {
    const copy = structuredClone(data.run);
    alter(copy);
    assert.throws(() => verifyRecording(copy));
  }
});
