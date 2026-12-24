import { readFileSync } from 'node:fs';
import { digest, verifyRecording } from '../src/server/protocol.js';
import { compare, metrics } from '../src/shared/analysis.js';
import type { Experiment } from '../src/shared/contract.js';
import assert from 'node:assert/strict';

const path = process.argv[2] ?? 'evidence/experiment.json';
const data = JSON.parse(readFileSync(path, 'utf8')) as { run: Experiment; sha256: string };
assert.equal(digest(data.run), data.sha256, 'Evidence digest does not match');
verifyRecording(data.run);
const { rows, ...stats } = compare(data.run);
console.log(
  JSON.stringify(
    {
      verified: data.run.id,
      sha256: data.sha256,
      pairs: rows.length,
      baselineUsage: metrics(data.run, 'baseline'),
      candidateUsage: metrics(data.run, 'candidate'),
      ...stats,
    },
    null,
    2,
  ),
);
