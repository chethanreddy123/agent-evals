// Build one offline HTML file from every recorded comparison, or from the given paths.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { digest, verifyRecording } from '../src/server/protocol.js';
import { offlineReport } from '../src/server/report.js';
import { recordedEvidence } from '../src/server/store.js';
import type { Experiment } from '../src/shared/contract.js';

const site = process.argv.includes('--site');
const asked = process.argv.slice(2).filter((arg) => arg !== '--site');
// The live app lists the newest import first. Keep the offline report in the same order.
const runs = (asked.length ? asked : recordedEvidence().reverse()).map((path) => {
  const { run, sha256 } = JSON.parse(readFileSync(path, 'utf8')) as {
    run: Experiment;
    sha256: string;
  };
  assert.equal(digest(run), sha256, `Evidence digest does not match: ${path}`);
  verifyRecording(run);
  return run;
});
if (site) {
  // A read-only website: one page, no server, no keys and no way to start a run.
  mkdirSync('dist/site', { recursive: true });
  writeFileSync('dist/site/index.html', offlineReport(runs, 'Agent Evals'));
  const headers = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'X-Robots-Tag': 'noindex',
  };
  const config = {
    headers: [
      {
        source: '/(.*)',
        headers: Object.entries(headers).map(([key, value]) => ({ key, value })),
      },
    ],
  };
  writeFileSync('dist/site/vercel.json', JSON.stringify(config, null, 2) + '\n');
  console.log(`Read-only site with ${runs.length} comparisons written to dist/site`);
} else {
  writeFileSync('dist/review.html', offlineReport(runs));
  console.log(`Offline report with ${runs.length} comparisons written to dist/review.html`);
}
