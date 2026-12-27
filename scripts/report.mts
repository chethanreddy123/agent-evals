// Build one offline HTML file from every recorded comparison, or from the given paths.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { digest, verifyRecording } from '../src/server/protocol.js';
import { offlineReport } from '../src/server/report.js';
import { recordedEvidence } from '../src/server/store.js';
import type { Experiment } from '../src/shared/contract.js';

const asked = process.argv.slice(2);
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
writeFileSync('dist/review.html', offlineReport(runs));
console.log(`Offline report with ${runs.length} comparisons written to dist/review.html`);
