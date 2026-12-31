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
// Check the tokenizer, template and model configuration as well as the weights.
const modelFiles = {
  'added_tokens.json': 'c0284b582e14987fbd3d5a2cb2bd139084371ed9acbae488829a1c900833c680',
  'chat_template.jinja': '40c21f34cf67d8c760ef72f8ad3ae5afad514299d4b06e91dd9a8d705af7b541',
  'config.json': '574349e5a343236546fda55e4744a76e181f534182d7dc60ff1bad7e7a502849',
  'generation_config.json': '835fffe355c9438e7a25be099b3fccaa98350b83451f9fd2d99512e74f1ade48',
  'merges.txt': '8831e4f1a044471340f7c0a83d7bd71306a5b867e95fd870f74d0c5308a904d5',
  'model.safetensors': '2a73c6c248601ab904e035548abd8e6abb65ea27dcb5f342fb0a8910eb44173f',
  'model.safetensors.index.json':
    '388d811b8b7c2608dd04cce1bcb04a8bf715d19b42790894e6d3427ff429a777',
  'special_tokens_map.json': '76862e765266b85aa9459767e33cbaf13970f327a0e88d1c65846c2ddd3a1ecd',
  'tokenizer.json': 'aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4',
  'tokenizer_config.json': '4397cc477eb6d79715ccd2000accd6b3531928f30029665832fa1b255f24d2b9',
  'vocab.json': 'ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910',
};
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
export function prepareHermes() {
  if (!process.env.HERMES_BIN) {
    mkdirSync(root, { recursive: true });
    process.env.HERMES_BIN = hermes();
    process.env.EVAL_ENGINE = 'Hermes Agent 0.21.1 · 6e07eb48';
  }
}
export async function launch() {
  if (process.env.EVAL_BACKEND) {
    prepareHermes();
    return;
  }
  if (process.platform !== 'darwin' || process.arch !== 'arm64')
    throw Error(
      'Automatic MLX setup requires Apple silicon. See README for a local model server or run npm start for recorded results.',
    );
  const port = Number(process.env.MLX_PORT || 8347);
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || (await portTaken(port)))
    throw Error('Choose an available MLX_PORT from 1024 to 65535.');
  console.log(
    'Preparing isolated Hermes and MLX runtimes. Initial model download is about 2.3 GB.',
  );
  prepareHermes();
  mkdirSync(root, { recursive: true });
  const server =
    process.env.MLX_BIN ||
    install('mlx-0.32.2', '3.12', 'mlx_lm.server', ['mlx-lm==0.32.2', 'mlx==0.33.0']);
  const directory = resolve(process.env.EVAL_MODEL_DIR || join(root, 'qwen-' + modelRev));
  if (
    !process.env.EVAL_MODEL_DIR &&
    Object.keys(modelFiles).some((name) => !existsSync(join(directory, name)))
  ) {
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
  for (const [name, expected] of Object.entries(modelFiles)) {
    const file = join(directory, name);
    if (!existsSync(file) || (await sha(file)) !== expected)
      throw Error('Missing or mismatched file ' + name + '. See the pinned model in the README.');
  }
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
  const stop = () => {
    if (child.exitCode === null) child.kill();
  };
  process.once('exit', stop);
  // A stop signal ends this process without an "exit" event, and the model would keep running.
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, stop);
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
