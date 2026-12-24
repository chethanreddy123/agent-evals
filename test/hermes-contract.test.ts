// Opt-in transport test. The Hermes process is real. The model is a stub.
// This test does not write to the experiment store or produce benchmark data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Settings } from '../src/server/settings.js';
import { Hermes } from '../src/server/hermes.js';
import { makePrompt } from '../src/shared/contract.js';

test(
  'Hermes CLI carries the selected skill, scratch tool and isolated memory only when enabled',
  { skip: process.env.TEST_HERMES !== '1', timeout: 90000 },
  async (t) => {
    const requests: string[] = [];
    const mock = createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk.toString();
      requests.push(raw);
      const q = JSON.parse(raw);
      const result = {
        model: q.model,
        choices: [
          {
            index: 0,
            finish_reason: requests.length === 1 ? 'tool_calls' : 'stop',
            message:
              requests.length === 1
                ? {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'call_list',
                        type: 'function',
                        function: { name: 'todo_list', arguments: '{}' },
                      },
                    ],
                  }
                : { role: 'assistant', content: 'transport check' },
          },
        ],
        usage: {
          prompt_tokens: 124,
          completion_tokens: 2,
          total_tokens: 126,
          prompt_tokens_details: { cached_tokens: requests.length >= 2 ? 36 : 0 },
        },
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    });
    await new Promise<void>((resolve) => mock.listen(0, '127.0.0.1', () => resolve()));
    t.after(() => {
      mock.closeAllConnections();
      mock.close();
    });
    const addr = mock.address();
    assert.ok(addr && typeof addr !== 'string');
    const settings = new Settings({
      HERMES_BIN: process.env.HERMES_BIN,
      EVAL_BACKEND: JSON.stringify({
        url: `http://127.0.0.1:${addr.port}/v1`,
        name: 'Test server',
        models: [
          {
            id: 'Qwen3-4B-Instruct-2507-4bit',
            servedId: 'test',
            revision: 'test',
            context: 262144,
          },
        ],
      }),
    });
    const { sample, runtime } = settings;
    const hermes = new Hermes(settings),
      signal = new AbortController().signal;
    const prompt = makePrompt(sample, sample.tasks[0]!);
    const withContext = await hermes.execute(
      { ...sample.candidate, tools: 'todo', memory: 'Office rule A7.' },
      prompt,
      runtime,
      signal,
    );
    const clean = await hermes.execute(sample.baseline, prompt, runtime, signal);
    assert.equal(withContext.answer, 'transport check');
    assert.equal(withContext.trace.steps[0]?.skillLoaded, true);
    assert.equal(withContext.trace.steps[0]?.memoryLoaded, true);
    assert.deepEqual(withContext.trace.steps[0]?.tools, ['todo_list']);
    assert.deepEqual(clean.trace.usage, { input: 124, output: 2, cached: 36 });
    assert.equal(clean.trace.steps[0]?.memoryLoaded, false);
    assert.equal(clean.trace.steps[0]?.skillLoaded, false);
    assert.deepEqual(clean.trace.steps[0]?.tools, []);
    assert.equal(requests.length, 3);
    assert.equal(withContext.trace.steps.length, 2);
    assert.deepEqual(withContext.trace.steps[0]?.calls, [{ name: 'todo_list', arguments: '{}' }]);
    assert.equal(withContext.trace.steps[1]?.observations.length, 1);
    assert.equal(JSON.parse(requests[1]!).messages.at(-1).role, 'tool');
    assert.deepEqual(withContext.trace.usage, { input: 248, output: 4, cached: 36 });
    assert.match(requests[0]!, /Office rule A7/);
    assert.doesNotMatch(requests[2]!, /Office rule A7|desk-rule|todo_list.*function/);
    assert.notEqual(clean.trace.session, withContext.trace.session);
    assert.equal(clean.trace.promptHash, withContext.trace.promptHash);
  },
);
