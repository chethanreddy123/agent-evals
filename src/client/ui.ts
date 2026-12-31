import type {
  Check,
  Experiment,
  Library,
  ModelCheck,
  RequestSpec,
  Status,
} from '../shared/contract.js';
const number = new Intl.NumberFormat('en-US');
export const format = (n: number | null) => (n === null ? '—' : number.format(n));
export const rate = (n: number | null) =>
  n === null ? '—' : (n * 100).toFixed(1).replace(/\.0$/, '') + '%';
export const diff = (n: number | null, unit = true) =>
  n === null
    ? '—'
    : (n > 0 ? '+' : n < 0 ? '−' : '') +
      (Math.abs(n) * 100).toFixed(1).replace(/\.0$/, '') +
      (unit ? ' points' : '');
export const time = (n: number | null) =>
  n === null
    ? '—'
    : n < 1000
      ? `${Math.round(n)} ms`
      : n < 60000
        ? `${(n / 1000).toFixed(1)} s`
        : `${Math.floor(n / 60000)}m ${Math.floor((n % 60000) / 1000)}s`;
export const price = (n: number | null) =>
  n === null ? 'Unpriced' : n === 0 ? '$0.00' : n < 0.0001 ? '<$0.0001' : '$' + n.toFixed(4);
export const dateText = (d: string) =>
  new Date(d).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
export const probability = (n: number | null) =>
  n === null ? '—' : n === 1 ? '1.000' : n < 0.001 ? '< 0.001' : n.toFixed(3);
export const busy = (status?: Status) => status === 'running' || status === 'queued';
export const factorName = { model: 'Model', skill: 'Skill', memory: 'Memory', tools: 'Tools' };
export const outcomeName = {
  gain: 'Improved',
  loss: 'Regressed',
  pass: 'Both passed',
  fail: 'Both failed',
  mixed: 'Mixed tie',
  missing: 'Unfinished',
};
/** Plain answers to "is it better?" */
export const answers = {
  better: {
    title: 'Better',
    tone: 'green',
  },
  worse: {
    title: 'Worse',
    tone: 'red',
  },
  tie: {
    title: 'Same',
    tone: 'neutral',
  },
  inconclusive: {
    title: 'Not proven',
    // Amber is kept for critical risk.
    tone: 'neutral',
  },
} as const;
export const statusLabel: Record<Status, string> = {
  complete: 'Completed',
  queued: 'Queued',
  running: 'Running',
  incomplete: 'Incomplete',
  cancelled: 'Cancelled',
};
export const ruleLabel = { exact: 'Exact text', json: 'JSON fields', phrases: 'Phrases' };
export function expected(rule: Check) {
  switch (rule.kind) {
    case 'exact':
      return rule.expected;
    case 'json':
      return JSON.stringify(rule.expected);
    case 'phrases':
      return `Require: ${rule.all.join(', ')}${rule.none.length ? '\nExclude: ' + rule.none.join(', ') : ''}`;
  }
}
export const oneLine = (str: string) =>
  str
    .split('\n')
    .find((l) => l.startsWith('Customer: '))
    ?.slice(10) ?? str.replaceAll('\n', ' ');
export const errorText = (e: unknown) =>
  // The browser reports an unreachable server as a TypeError.
  e instanceof TypeError
    ? 'Can’t reach the local server. Run npm start, then refresh.'
    : e instanceof Error
      ? e.message
      : 'Something went wrong. Please try again.';
export const deepCopy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api/' + path, {
    signal: AbortSignal.timeout(12000),
    ...init,
    redirect: 'error',
  });
  if (!response.ok) {
    const result = await response
      .json()
      .catch(() => ({ message: 'Could not reach the local service.' }));
    throw Error(String(result?.message ?? 'Request failed.'));
  }
  return (await response.json()) as T;
}
export const api = {
  library: () => json<Library>('workspace'),
  run: (id: string) => json<Experiment>('experiments/' + encodeURIComponent(id)),
  create: (request: RequestSpec, key: string) =>
    json<Experiment>('experiments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(request),
    }),
  resume: (id: string) =>
    json<Experiment>('experiments/' + encodeURIComponent(id) + '/resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }),
  check: (model: string) =>
    json<ModelCheck>('models/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
      // The server gives the model 15 seconds.
      signal: AbortSignal.timeout(20000),
    }),
  cancel: (id: string) =>
    json<Experiment>('experiments/' + encodeURIComponent(id) + '/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    }),
};
export function saveJson(filename: string, value: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
