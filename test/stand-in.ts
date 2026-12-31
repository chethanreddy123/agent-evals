// Settings and a runner that need no model and no Hermes installation.
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { Settings } from '../src/server/settings.js';
import type { Inference } from '../src/server/hermes.js';
import { digest, newExperiment } from '../src/server/protocol.js';
import type { Experiment, Spec } from '../src/shared/contract.js';

export function testSettings(env: NodeJS.ProcessEnv = {}) {
  const settings = new Settings(env);
  settings.health = async () => ({
    ready: true,
    enabledModels: [settings.sample.baseline.model],
    runtime: settings.runtime,
    reason: '',
    budgetUsd: settings.budgetUsd,
  });
  return settings;
}
export interface Call {
  /** The candidate name is unique per experiment, so a call can be traced back to it. */
  prompt: string;
  agent: string;
}
/** A model that charges one dollar per million tokens. */
export const priced = {
  EVAL_BACKEND: JSON.stringify({
    name: 'Test',
    url: 'http://127.0.0.1:9/v1',
    models: [
      {
        id: 'test-model',
        servedId: 'test-model',
        revision: 'test',
        context: 64000,
        inputPerMillion: 1,
        outputPerMillion: 1,
      },
    ],
  }),
};
/** Answers after `ms`, or never when `ms` is null. Each call reports to `seen` and costs `usd`. */
export function standIn({
  ms = 5,
  usd = 0,
  seen,
}: {
  ms?: number | null;
  usd?: number;
  seen?: (call: Call, live: number) => void;
} = {}): Inference {
  let live = 0;
  return {
    async execute(agent, prompt, _runtime, signal) {
      seen?.({ prompt, agent: agent.name }, ++live);
      try {
        await wait(ms ?? 60000, null, { signal });
      } finally {
        live--;
      }
      const usage = { input: usd * 1e6, output: 0, cached: null };
      const step = {
        turn: 1,
        elapsedMs: 1,
        requestHash: '',
        systemHash: '',
        skillLoaded: false,
        memoryLoaded: false,
        tools: [],
        finish: 'stop',
        calls: [],
        observations: [],
        usage,
      };
      return {
        answer: '{"route":"book","write":true}',
        trace: {
          session: randomUUID(),
          model: agent.model,
          steps: usd ? [step] : [],
          usage: usd ? usage : null,
          promptHash: digest(prompt),
        },
      };
    },
  };
}
/** Three tasks, two agents, one repeat: six runs. */
export function smallSpec(name = 'Small', tasks = 3, env: NodeJS.ProcessEnv = {}): Spec {
  const { sample } = new Settings(env);
  return {
    ...sample,
    name,
    tasks: sample.tasks.slice(0, tasks),
    baseline: { ...sample.baseline, name: name + ' A' },
    candidate: { ...sample.candidate, name: name + ' B' },
    repeats: 1,
  };
}
export const smallRun = (name?: string, tasks?: number) =>
  newExperiment(smallSpec(name, tasks), new Settings({}).runtime);
export const graded = (run: Experiment) => run.cells.filter((c) => c.state === 'complete');
export async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, ms = 15000) {
  for (const start = Date.now(); Date.now() - start < ms; await wait(10)) {
    const value = await read();
    if (done(value)) return value;
  }
  throw Error('Test timeout');
}
