import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { digest, verifyRecording } from '../src/server/protocol.js';
import { offlineReport } from '../src/server/report.js';
import type { Experiment } from '../src/shared/contract.js';

const path = process.argv[2] ?? 'evidence/experiment.json';
const { run, sha256 } = JSON.parse(readFileSync(path, 'utf8')) as {
  run: Experiment;
  sha256: string;
};
assert.equal(digest(run), sha256, 'Evidence digest does not match');
verifyRecording(run);
writeFileSync('dist/review.html', offlineReport(run));
console.log('Offline report written to dist/review.html');
