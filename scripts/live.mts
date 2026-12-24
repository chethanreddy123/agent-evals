// Reproducible local inference on Apple silicon. Other systems can point
// the same TypeScript adapter at a preconfigured loopback endpoint.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { connect } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';

const hermesRev = '6e07eb48387044dbcaf12490931c2b8ca7ec8653';
const model = 'mlx-community/Qwen3-4B-Instruct-2507-4bit';
const modelRev = '50d427756c6b1b2fe0c0a10f67fbda1fc8e82c1b';
const weights = '2a73c6c248601ab904e035548abd8e6abb65ea27dcb5f342fb0a8910eb44173f';
const root = resolve('.local/runtime');
function exec(binary: string, ...args: string[]) {
  execFileSync(binary, args, {
    stdio: 'inherit',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', HF_HUB_DISABLE_IMPLICIT_TOKEN: '1' },
  });
}
function install(name: string, python: string, exe: string, dependencies: string[]) {
  const venv = join(root, name);
  const entry = join(venv, 'bin', exe);
  if (!existsSync(entry)) {
    if (!existsSync(join(venv, 'bin/python'))) exec('uv', 'venv', '--python', python, venv);
    exec('uv', 'pip', 'install', '--python', join(venv, 'bin/python'), ...dependencies);
  }
  return entry;
}
function hermes() {
  const source = join(root, 'hermes-' + hermesRev);
  if (!existsSync(join(source, '.git'))) exec('git', 'init', '-q', source);
  if (!existsSync(join(source, 'pyproject.toml'))) {
    exec(
      'git',
      '-C',
      source,
      'fetch',
      '--depth=1',
      '--no-tags',
      'https://github.com/NousResearch/hermes-agent.git',
      hermesRev,
    );
    exec('git', '-C', source, 'checkout', '--detach', hermesRev);
  }
  const head = execFileSync('git', ['-C', source, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
  if (head !== hermesRev) throw Error('Unexpected Hermes checkout. Verify the runtime folder.');
  return install('hermes-env-' + hermesRev.slice(0, 8), '3.11', 'hermes', ['-e', source]);
}
async function sha(path: string) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}
function portTaken(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}
export async function launch() {
  if (process.platform !== 'darwin' || process.arch !== 'arm64')
    throw Error(
      'Automatic MLX setup requires Apple silicon. See README for a local model server or run npm start for recorded results.',
    );
  const port = Number(process.env.MLX_PORT || 8347);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || (await portTaken(port)))
    throw Error('Choose an available MLX_PORT from 1024 to 65535.');
  mkdirSync(root, { recursive: true });
  console.log(
    'Preparing isolated Hermes and MLX runtimes. Initial model download is about 2.3 GB.',
  );
  if (!process.env.HERMES_BIN) {
    process.env.HERMES_BIN = hermes();
    process.env.EVAL_ENGINE = 'Hermes Agent 0.21.1 · 6e07eb48';
  }
  const server =
    process.env.MLX_BIN ||
    install('mlx-0.32.2', '3.12', 'mlx_lm.server', ['mlx-lm==0.32.2', 'mlx==0.33.0']);
  const directory = resolve(process.env.EVAL_MODEL_DIR || join(root, 'qwen-' + modelRev));
  const file = join(directory, 'model.safetensors');
  if (!process.env.EVAL_MODEL_DIR && !existsSync(file)) {
    exec(
      join(dirname(server), 'hf'),
      'download',
      model,
      '--revision',
      modelRev,
      '--local-dir',
      directory,
    );
  }
  if (!existsSync(file) || (await sha(file)) !== weights)
    throw Error('Missing or mismatched local weights. See the pinned model in the README.');
  const url = `http://127.0.0.1:${port}/v1`;
  const servedId = realpathSync(directory);
  const home = join(root, 'isolated-mlx');
  mkdirSync(join(home, 'hub'), { recursive: true });
  const child = spawn(
    server,
    [
      '--model',
      servedId,
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--temp',
      '0',
      '--max-tokens',
      '256',
      '--allowed-origins',
      'http://127.0.0.1:' + String(process.env.EVAL_PORT || 4321),
      '--log-level',
      'WARNING',
      '--prompt-cache-size',
      '2',
    ],
    {
      stdio: 'inherit',
      env: {
        HOME: home,
        HF_HOME: home,
        HF_HUB_OFFLINE: '1',
        TRANSFORMERS_OFFLINE: '1',
        LANG: 'en_US.UTF-8',
        PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
      },
    },
  );
  child.on('error', (e) => {
    console.error('MLX could not start', e.message);
    process.exitCode = 1;
  });
  process.once('exit', () => {
    if (child.exitCode === null) child.kill();
  });
  let ready = false;
  for (
    let n = 0;
    n < 180 && child.pid && child.exitCode === null && child.signalCode === null;
    n++
  ) {
    try {
      const res = await fetch(url + '/models', {
        signal: AbortSignal.timeout(1200),
        redirect: 'error',
      });
      if (res.ok && JSON.stringify(await res.json()).includes(servedId)) {
        ready = true;
        break;
      }
    } catch {
      /* Loading weights. No inference requests are made during startup. */
    }
    await wait(500);
  }
  if (!ready) {
    child.kill();
    throw Error('Local inference did not start. Check MLX output.');
  }
  child.unref();
  process.env.EVAL_BACKEND = JSON.stringify({
    name: 'MLX · local',
    url,
    models: [
      {
        id: 'Qwen3-4B-Instruct-2507-4bit',
        servedId,
        context: 262144,
        revision: model + '@' + modelRev,
        inputPerMillion: 0,
        outputPerMillion: 0,
      },
    ],
  });
}
