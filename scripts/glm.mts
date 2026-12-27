// Start the GLM adapter and the workbench. Supply credentials in the environment.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

if (!process.env.ZHIPU_AI_API_KEY) throw Error('Set ZHIPU_AI_API_KEY to start GLM mode.');
const proxyPort = Number(process.env.GLM_PROXY_PORT ?? 8350);
const hermes = process.env.HERMES_BIN || resolve('.local/runtime/hermes-env-6e07eb48/bin/hermes');
if (!existsSync(hermes)) throw Error('Set HERMES_BIN to the Hermes CLI executable.');
const proxy = spawn(
  process.execPath,
  [fileURLToPath(new URL('./glm-proxy.mjs', import.meta.url))],
  {
    stdio: 'inherit',
    env: process.env,
  },
);
let app: ReturnType<typeof spawn> | undefined;
const stop = () => {
  app?.kill('SIGTERM');
  proxy.kill('SIGTERM');
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
process.once('exit', stop);
let ready = false;
for (let i = 0; i < 50 && proxy.exitCode === null; i++) {
  try {
    ready = (
      await fetch(`http://127.0.0.1:${proxyPort}/v1/models`, { signal: AbortSignal.timeout(500) })
    ).ok;
    if (ready) break;
  } catch {
    /* wait for the local listener */
  }
  await wait(200);
}
if (!ready) {
  stop();
  throw Error('GLM adapter did not start.');
}
const env = { ...process.env };
delete env.ZHIPU_AI_API_KEY;
env.HERMES_BIN = hermes;
env.EVAL_ENGINE = 'Hermes Agent 0.21.1 · 6e07eb48';
env.EVAL_DATA ||= '.local/glm-data';
env.EVAL_MAX_TOKENS ||= '2048';
env.EVAL_BACKEND = JSON.stringify({
  name: 'Z.AI · GLM API',
  url: `http://127.0.0.1:${proxyPort}/v1`,
  models: ['glm-5.4', 'glm-5.3'].map((id) => ({
    id,
    servedId: id,
    context: id === 'glm-5.4' ? 1000000 : 200000,
    revision: `Z.AI API · ${id}`,
    inputPerMillion: 1.4,
    outputPerMillion: 4.4,
  })),
});
app = spawn(process.execPath, [resolve('dist/src/server/main.js')], { stdio: 'inherit', env });
app.on('exit', (code) => {
  proxy.kill();
  process.exitCode = code ?? 1;
});
