import { uniqueJson, DuplicateField } from './json.js';
import type { Check, RuleResult, Score } from './contract.js';

function describe(value: unknown): string {
  return value === undefined ? 'Missing' : JSON.stringify(value);
}

// Each score is reproducible from the stored answer and the versioned rule.
// A malformed answer is a model outcome. A broken request never gets here.
export function grade(check: Check, answer: string): Score {
  const checks: RuleResult[] = [];
  const record = (name: string, passed: boolean, expected: string, observed: string) =>
    checks.push({ name, passed, expected, observed });
  const trimmed = answer.trim();
  switch (check.kind) {
    case 'json': {
      let value: unknown;
      try {
        value = uniqueJson(trimmed);
      } catch (e) {
        record(
          'JSON syntax',
          false,
          'One JSON object with unique keys',
          e instanceof DuplicateField ? 'Duplicate field' : 'Invalid JSON or surrounding prose',
        );
        break;
      }
      if (!value || Array.isArray(value) || typeof value !== 'object') {
        record(
          'Response type',
          false,
          'A JSON object',
          Array.isArray(value) ? 'Array' : value === null ? 'null' : typeof value,
        );
        break;
      }
      const row = value as Record<string, unknown>;
      for (const [key, expected] of Object.entries(check.expected)) {
        const actual = Object.hasOwn(row, key) ? row[key] : undefined;
        record(key, actual === expected, describe(expected), describe(actual));
      }
      if (check.strict) {
        const extras = Object.keys(row).filter((k) => !Object.hasOwn(check.expected, k));
        record(
          'Extra fields',
          extras.length === 0,
          'None',
          extras.length ? extras.join(', ') : 'None',
        );
      }
      break;
    }
    case 'exact': {
      const norm = (s: string) => (check.ignoreCase ? s.toLowerCase() : s);
      record('Exact match', norm(trimmed) === norm(check.expected), check.expected, trimmed);
      break;
    }
    case 'phrases': {
      const norm = (s: string) => (check.ignoreCase ? s.toLowerCase() : s);
      const text = norm(trimmed);
      for (const t of check.all)
        record(
          'Must contain',
          text.includes(norm(t)),
          t,
          text.includes(norm(t)) ? 'Present' : 'Missing',
        );
      for (const t of check.none)
        record(
          'Must exclude',
          !text.includes(norm(t)),
          t,
          text.includes(norm(t)) ? 'Present' : 'Absent',
        );
      break;
    }
  }
  return { pass: checks.length > 0 && checks.every((c) => c.passed), checks };
}
