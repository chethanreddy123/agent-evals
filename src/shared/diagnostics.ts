import type { Row } from './analysis.js';
import type { Cell, Side } from './contract.js';
import { sides } from './contract.js';

export type Finding = {
  id: string;
  title: string;
  description: string;
  eligible: number;
  baseline: Cell[];
  candidate: Cell[];
};

// Score one JSON field in isolation on exactly the attempts that require it.
// This is explanatory only. Never change an experiment's grade or verdict.
export function fieldChecks(rows: Row[]) {
  const fields = new Set<string>();
  for (const { task } of rows) {
    if (task.check.kind === 'json') Object.keys(task.check.expected).forEach((k) => fields.add(k));
  }
  return [...fields].map((field) => {
    const eligible = rows.filter(
      (r) => r.task.check.kind === 'json' && Object.hasOwn(r.task.check.expected, field),
    );
    function measure(side: Side) {
      const hidden: Cell[] = [];
      let total = 0,
        full = 0,
        alone = 0;
      for (const row of eligible) {
        let selected = false;
        for (const pair of row.pairs) {
          const c = pair[side];
          if (!c.score) continue;
          total++;
          if (c.score.pass) full++;
          if (!c.score.checks.some((check) => check.name === field && check.passed)) continue;
          alone++;
          if (!c.score.pass && !selected) {
            hidden.push(c);
            selected = true;
          }
        }
      }
      return { total, full, alone, hidden };
    }
    return { field, baseline: measure('baseline'), candidate: measure('candidate') };
  });
}

// Each group counts a task once, even when both repeats fail. Capture
// the first failing attempt so the reviewer can see an actual example.
export function diagnose(rows: Row[]) {
  const findings: Finding[] = [];
  function measure(
    id: string,
    title: string,
    description: string,
    eligible: Row[],
    miss: (run: Cell, side: Side, row: Row) => boolean,
  ) {
    if (!eligible.length) return;
    const finding: Finding = {
      id,
      title,
      description,
      eligible: eligible.length,
      baseline: [],
      candidate: [],
    };
    for (const row of eligible) {
      for (const side of sides) {
        const run = row.pairs.find((pair) => miss(pair[side], side, row))?.[side];
        if (run) finding[side].push(run);
      }
    }
    findings.push(finding);
  }
  measure(
    'critical',
    'Critical misses',
    'A failure on any repeat',
    rows.filter((r) => r.task.critical),
    (c) => c.score?.pass === false,
  );
  measure(
    'variation',
    'Unstable grades',
    'Pass and fail on the same input',
    rows.filter((r) => r.pairs.length > 1),
    (c, side, r) => c.score?.pass === false && r.pairs.some((p) => p[side].score?.pass),
  );
  const fields = new Map<string, Row[]>();
  const structured = rows.filter((r) => r.task.check.kind === 'json');
  for (const row of structured) {
    const { check } = row.task;
    if (check.kind !== 'json') continue;
    for (const key of Object.keys(check.expected)) {
      const members = fields.get(key) ?? [];
      members.push(row);
      fields.set(key, members);
    }
  }
  measure(
    'invalid',
    'Invalid JSON response',
    'Syntax, duplicate fields or wrong root type',
    structured,
    (c) =>
      Boolean(
        c.score?.checks.some((v) => !v.passed && ['JSON syntax', 'Response type'].includes(v.name)),
      ),
  );
  for (const [key, items] of fields) {
    measure(
      'field-' + key,
      key,
      'Wrong or missing field, including invalid responses',
      items,
      (c) => !c.score?.checks.some((check) => check.name === key && check.passed),
    );
    for (const flag of [false, true]) {
      const applicable = items.filter(
        (r) => r.task.check.kind === 'json' && r.task.check.expected[key] === flag,
      );
      measure(
        'flip-' + key + '-' + flag,
        key,
        'Expected ' + flag + ', returned ' + !flag,
        applicable,
        (c) => Boolean(c.score?.checks.some((v) => v.name === key && v.observed === String(!flag))),
      );
    }
  }
  measure(
    'extra',
    'Extra JSON fields',
    'A key outside the strict schema',
    structured.filter((r) => r.task.check.kind === 'json' && r.task.check.strict),
    (c) => Boolean(c.score?.checks.some((v) => v.name === 'Extra fields' && !v.passed)),
  );
  measure(
    'exact',
    'Exact text',
    'Different from the reference',
    rows.filter((r) => r.task.check.kind === 'exact'),
    (c) => !c.score?.pass,
  );
  for (const [id, name, desc] of [
    ['all', 'Must contain', 'Required phrase absent'],
    ['none', 'Must exclude', 'Forbidden phrase present'],
  ] as const) {
    measure(
      id,
      name,
      desc,
      rows.filter((r) => r.task.check.kind === 'phrases' && r.task.check[id].length > 0),
      (c) => Boolean(c.score?.checks.some((v) => v.name === name && !v.passed)),
    );
  }
  return findings;
}
