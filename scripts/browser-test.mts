// A real headless review server. The browser suite never gets a live
// inference endpoint and must not reuse a developer's on-disk experiments.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'agent-evals-browser-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
process.env.EVAL_PORT = process.env.BROWSER_TEST_PORT || '4362';
process.env.EVAL_DATA = dir;
delete process.env.EVAL_BACKEND;
delete process.env.EVAL_ENGINE;
await import('../src/server/main.js');
