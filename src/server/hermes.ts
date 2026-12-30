import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import type { Config, Runtime, Trace } from '../shared/contract.js';
import { ModelBoundary, EngineError } from './model-boundary.js';
import type { Settings } from './settings.js';
import { digest, totalUsage } from './protocol.js';

export type Outcome = { answer: string; trace: Trace };
export interface Inference {
  execute(agent: Config, prompt: string, runtime: Runtime, cancel: AbortSignal): Promise<Outcome>;
}

const usageFile = z.object({
  completed: z.literal(true),
  failed: z.literal(false),
  session_id: z.string().min(1).max(128),
  model: z.string(),
  api_calls: z.number().int().positive(),
  input_tokens: z.number().int().nonnegative().nullish(),
  cache_read_tokens: z.number().int().nonnegative().nullish(),
  cache_write_tokens: z.number().int().nonnegative().nullish(),
  output_tokens: z.number().nonnegative().nullish(),
});

function invoke(
  binary: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
) {
  return new Promise<string>((resolve, reject) => {
    signal.throwIfAborted();
    const group = process.platform !== 'win32';
    const child = spawn(binary, args, {
      cwd,
      env,
      shell: false,
      detached: group,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const chunks: Buffer[] = [];
    let bytes = 0;
    let closed = false;
    function stop() {
      // A helper process can hold the output open after Hermes itself has exited,
      // so stop the whole group until the output closes.
      if (child.pid === undefined || closed) return;
      try {
        if (group) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        /* already stopped */
      }
    }
    signal.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 65536) stop();
      else chunks.push(chunk);
    });
    child.on('error', () =>
      reject(new EngineError('unavailable', 'Could not start Hermes. Check the CLI installation.')),
    );
    child.on('close', (code) => {
      closed = true;
      signal.removeEventListener('abort', stop);
      if (code !== 0 || bytes > 65536)
        reject(
          new EngineError(
            'engine',
            'Hermes did not complete. Check the binary, model and configuration.',
          ),
        );
      else
        resolve(
          Buffer.concat(chunks)
            .toString('utf8')
            .replace(/\r?\n$/, ''),
        );
    });
  });
}

async function prepare(
  root: string,
  gateway: ModelBoundary,
  agent: Config,
  context: number,
  runtime: Runtime,
) {
  const home = join(root, 'profile');
  const empty = join(root, 'empty');
  await Promise.all([home, empty].map((path) => mkdir(path, { mode: 0o700 })));
  const url = await gateway.listen();
  const config = {
    model: {
      provider: 'custom',
      default: agent.model,
      base_url: url,
      api_key: gateway.token,
      context_length: context,
      streaming: false,
    },
    auxiliary: { title_generation: { enabled: false }, background_review: { enabled: false } },
    memory: { memory_enabled: !!agent.memory, user_profile_enabled: false, write_approval: true },
    agent: { max_turns: runtime.maxCalls, reasoning_effort: 'none' },
    tools: { tool_search: { enabled: 'off' } },
    skills: { scan_project: false },
    curator: { enabled: false },
    checkpoints: { enabled: false },
    display: { streaming: false },
    compression: { enabled: false },
  };
  await writeFile(join(home, 'config.yaml'), JSON.stringify(config), { mode: 0o600 });
  if (agent.skill) {
    const skillDir = join(home, 'skills', 'desk-rule');
    await mkdir(skillDir, { recursive: true, mode: 0o700 });
    await writeFile(
      join(skillDir, 'SKILL.md'),
      `---\nname: desk-rule\ndescription: Apply the operator's routing playbook.\n---\n${agent.skill}\n`,
      { mode: 0o600 },
    );
  }
  if (agent.memory) {
    await mkdir(join(home, 'memories'), { mode: 0o700 });
    await writeFile(
      join(home, 'memories', 'MEMORY.md'),
      `Desk memory snapshot\n${agent.memory}\n`,
      { mode: 0o600 },
    );
  }
  // No inheritance of provider keys, private profile, workspace rules or plugins.
  return {
    HOME: root,
    TMPDIR: root,
    PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
    TZ: 'UTC',
    LANG: 'en_US.UTF-8',
    HERMES_HOME: home,
    HERMES_BUNDLED_SKILLS: empty,
    HERMES_BUNDLED_PLUGINS: empty,
    OPENAI_BASE_URL: url,
    OPENAI_API_KEY: gateway.token,
    NO_COLOR: '1',
    PYTHONNOUSERSITE: '1',
    HERMES_NO_UPDATE_CHECK: '1',
    // Keep optional provider installations out of the measured path.
    HERMES_DISABLE_LAZY_INSTALLS: '1',
    UV_OFFLINE: '1',
    PIP_NO_INDEX: '1',
    AWS_EC2_METADATA_DISABLED: 'true',
    HTTP_PROXY: 'http://127.0.0.1:1',
    HTTPS_PROXY: 'http://127.0.0.1:1',
    NO_PROXY: '127.0.0.1,localhost',
  };
}

export class Hermes implements Inference {
  constructor(private readonly settings: Settings) {}
  async execute(
    agent: Config,
    prompt: string,
    runtime: Runtime,
    cancel: AbortSignal,
  ): Promise<Outcome> {
    const { hermes, backend } = this.settings;
    const binding = backend?.models.find((m) => m.id === agent.model);
    if (!hermes || !backend || !binding)
      throw new EngineError('unavailable', 'No matching model or Hermes executable.');
    const root = await mkdtemp(join(await realpath(tmpdir()), 'agent-eval-'));
    const deadline = AbortSignal.timeout(runtime.timeoutMs);
    const cleanup = new AbortController();
    const signal = AbortSignal.any([cancel, deadline, cleanup.signal]);
    const gateway = new ModelBoundary({ agent, backend, binding, root, signal, prompt, runtime });
    try {
      const env = await prepare(root, gateway, agent, binding.context, runtime);
      const usagePath = join(root, 'usage.json');
      // Always narrow Hermes to a single, disposable, non-networked tool.
      // The boundary rejects any call at all when this configuration says "none".
      const args = [
        '--provider',
        'custom',
        '--model',
        agent.model,
        '--toolsets',
        'todo',
        ...(agent.skill ? ['--skills', 'desk-rule'] : []),
        '--usage-file',
        usagePath,
        '--oneshot=' + prompt,
      ];
      const answer = await invoke(hermes, args, root, env, signal);
      const usage = usageFile.safeParse(JSON.parse(await readFile(usagePath, 'utf8')));
      if (
        !usage.success ||
        !answer.trim() ||
        usage.data.model !== agent.model ||
        usage.data.api_calls !== gateway.steps.length
      )
        throw new EngineError(
          'engine',
          'Hermes did not confirm completion for the expected model and number of turns.',
        );
      gateway.verifyOutput(answer);
      const totals = totalUsage(gateway.steps);
      // Chat usage includes cached prompt tokens. Hermes separates fresh
      // input and cache reads. Check both buckets and never charge twice.
      const cached = usage.data.cache_read_tokens ?? 0;
      if (
        totals &&
        (cached !== (totals.cached ?? 0) ||
          (usage.data.cache_write_tokens ?? 0) !== 0 ||
          usage.data.input_tokens !== totals.input - cached ||
          usage.data.output_tokens !== totals.output)
      )
        throw new EngineError('invalid', 'Provider and Hermes token counts disagree.');
      return {
        answer,
        trace: {
          session: usage.data.session_id,
          model: agent.model,
          steps: gateway.steps,
          usage: totals,
          promptHash: digest(prompt),
        },
      };
    } catch (e) {
      // Looping on a tool is how the agent behaved, so it must not be repeated until it passes.
      const outOfCalls =
        gateway.steps.length >= runtime.maxCalls && gateway.steps.at(-1)!.calls.length > 0;
      const failure = cancel.aborted
        ? new EngineError('cancelled', 'Cancelled by the operator.')
        : deadline.aborted
          ? new EngineError('timeout', 'Hermes exceeded the time limit for this run.')
          : outOfCalls
            ? new EngineError('invalid', `No answer after ${runtime.maxCalls} model calls.`)
            : (gateway.failure ??
              (e instanceof EngineError
                ? e
                : new EngineError(
                    'engine',
                    'No verifiable completion. Check the Hermes environment and usage file.',
                  )));
      if (gateway.steps.length)
        failure.trace = {
          session: 'Not confirmed',
          model: agent.model,
          steps: gateway.steps,
          usage: totalUsage(gateway.steps),
          promptHash: digest(prompt),
        };
      throw failure;
    } finally {
      cleanup.abort();
      gateway.close();
      await rm(root, { recursive: true, force: true, maxRetries: 2 });
    }
  }
}
