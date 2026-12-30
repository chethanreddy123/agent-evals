import { ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Experiment } from '../shared/contract.js';
import { digest } from './protocol.js';

const asset = (name: string) => readFileSync(resolve('dist/client', name), 'utf8');
function bundledClient() {
  const manifest = JSON.parse(asset('.vite/manifest.json')) as Record<string, { file: string }>;
  const js = asset(manifest['index.html']!.file);
  const css = asset(manifest['style.css']!.file);
  if (/<\/script/i.test(js) || /<\/style/i.test(css)) {
    throw Error('Unexpected closing tag in the offline bundle.');
  }
  const licenses = [
    asset('.vite/license.md'),
    'Geist',
    readFileSync('node_modules/@fontsource-variable/geist/LICENSE', 'utf8'),
  ].join('\n');
  const hash = createHash('sha256').update(js).digest('base64');
  return { css, js, licenses, hash };
}

// This is the production reader. Keep user data out of executable code, block
// network connections and include only the requested experiments in the file.
export function offlineReport(
  input: Experiment | Experiment[],
  title = 'Agent Evals · Offline report',
) {
  const runs = [input].flat();
  if (!runs.length || runs.some((run) => run.status !== 'complete')) {
    throw new ConflictException('Only completed experiments can be exported as HTML.');
  }
  const { css, js, licenses, hash } = bundledClient();
  const recordings = runs.map((run) => ({ sha256: digest(run), run }));
  const data = JSON.stringify({ recordings }).replaceAll('<', '\\u003c');
  const notices = licenses.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<link rel="icon" href="data:,">
<style>${css}</style></head>
<body>
<noscript>Open this report in a browser with JavaScript enabled to inspect the recorded runs.</noscript>
<div id="app"></div>
<pre hidden id="third-party-licenses">${notices}</pre>
<script id="recording" type="application/json">${data}</script>
<script type="module">${js}</script>
</body></html>`;
}
