import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hermes } from '../src/server/hermes.js';
import { EngineError } from '../src/server/model-boundary.js';
import { Settings } from '../src/server/settings.js';

// A small script stands in for the Hermes executable, so process handling can
// be checked without installing Hermes or calling a model.
function hermes(t: TestContext, script: string, backendPort = 1) {
  const folder = mkdtempSync(join(tmpdir(), 'fake-hermes-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const binary = join(folder, 'hermes');
  writeFileSync(binary, `#!${process.execPath}\n${script}`);
  chmodSync(binary, 0o700);
  const settings = new Settings({
    HERMES_BIN: binary,
    EVAL_BACKEND: JSON.stringify({
      url: `http://127.0.0.1:${backendPort}/v1`,
      name: 'Fixture',
      models: [{ id: 'local', servedId: 'served', context: 64000, revision: 'test' }],
    }),
  });
  const agent = { ...settings.sample.baseline, model: 'local', skill: '', memory: '' };
  return (timeoutMs: number) =>
    new Hermes(settings).execute(
      agent,
      'Read this.',
      { ...settings.runtime, timeoutMs },
      new AbortController().signal,
    );
}

test('the time limit also stops a helper that outlives Hermes', async (t) => {
  const run = hermes(
    t,
    `require('node:child_process')
      .spawn('/bin/sleep', ['20'], { stdio: ['ignore', 'inherit', 'ignore'] }).unref();
    process.exit(0);`,
  );
  const begin = performance.now();
  await assert.rejects(run(800), (e) => e instanceof EngineError && e.kind === 'timeout');
  assert.ok(performance.now() - begin < 6000);
});

test('a truncated reply is unscored but keeps its observed model call', async (t) => {
  const server = createServer((req, res) => {
    req.resume();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        model: 'served',
        choices: [{ finish_reason: 'length', message: { role: 'assistant', content: 'Cut' } }],
        usage: { prompt_tokens: 12, completion_tokens: 3 },
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as { port: number };
  const run = hermes(
    t,
    `fetch(process.env.OPENAI_BASE_URL + '/chat/completions', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + process.env.OPENAI_API_KEY },
      body: JSON.stringify({
        model: 'local',
        messages: [
          { role: 'system', content: 'System' },
          { role: 'user', content: 'Read this.' },
        ],
      }),
    }).then(() => process.exit(1));`,
    port,
  );
  await assert.rejects(run(8000), (e) => {
    assert.ok(e instanceof EngineError);
    assert.match(e.message, /output budget/);
    assert.equal(e.trace?.steps.length, 1);
    assert.deepEqual(e.trace?.usage, { input: 12, output: 3, cached: null });
    return true;
  });
});
