// The entrypoint intentionally uses only Node built-ins. A fresh checkout
// starts with npm start, including the locked install and both builds.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

process.umask(0o077);
const cli = process.env.npm_execpath;
if (!cli) throw Error('Start this project with npm start.');
const npm = (...args: string[]) =>
  execFileSync(process.execPath, [cli, ...args], { stdio: 'inherit' });
const stamp = 'node_modules/.evals-lock';
const key = createHash('sha256')
  .update(readFileSync('package-lock.json'))
  .update(process.versions.node)
  .digest('hex');
if (
  !existsSync(stamp) ||
  readFileSync(stamp, 'utf8') !== key ||
  !existsSync('node_modules/.bin/vite')
) {
  npm('ci', '--ignore-scripts', '--include=dev', '--no-audit', '--no-fund');
  writeFileSync(stamp, key);
}
npm('run', 'build');
const local = process.argv.includes('--live');
if (process.argv.includes('--cloud')) {
  const cloud = await import(pathToFileURL(resolve('dist/scripts/cloud.mjs')).href);
  await cloud.launchCloud(local);
} else if (local) {
  const live = await import(pathToFileURL(resolve('dist/scripts/live.mjs')).href);
  await live.launch();
}
await import(pathToFileURL(resolve('dist/src/server/main.js')).href);
