// Hosted-model mode. One process serves the workbench and a loopback adapter.
import type { AddressInfo } from 'node:net';
import { providers, revision } from './cloud-models.mjs';
import {
  availableModels,
  cloudProxy,
  configuredProviders,
  type LocalBackend,
} from './cloud-proxy.mjs';
import { launch, prepareHermes } from './live.mjs';

/** `withLocal` also starts the model on this computer, so one app offers both kinds. */
export async function launchCloud(withLocal = false) {
  const names = [
    ...Object.values(providers).map((p) => p.key as string),
    'GOOGLE_APPLICATION_CREDENTIALS',
    'VERTEX_AI_PROJECT_ID',
    'AZURE_OPENAI_ENDPOINT',
    'AZURE_OPENAI_KEY',
  ];
  const keys = Object.fromEntries(names.map((name) => [name, process.env[name]?.trim()]));
  const ready = configuredProviders(keys);
  const enabled = await availableModels(ready);
  if (!enabled.length) throw Error(`Copy .env.example to .env and set at least one provider.`);
  // Only the adapter closure keeps the keys from here on.
  for (const name of names) delete process.env[name];
  let local: LocalBackend | undefined;
  if (withLocal) {
    await launch();
    local = JSON.parse(process.env.EVAL_BACKEND!) as LocalBackend;
  } else prepareHermes();
  const server = cloudProxy(keys, fetch, { models: enabled, local });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  server.unref();
  const { port } = server.address() as AddressInfo;
  process.env.EVAL_MAX_TOKENS ??= '2048';
  process.env.EVAL_BACKEND = JSON.stringify({
    name: local ? 'Hosted and local models' : 'Hosted model APIs',
    url: `http://127.0.0.1:${port}/v1`,
    models: [
      ...enabled.map((m) => ({
        id: m.id,
        servedId: m.id,
        context: m.context,
        revision: revision(m, ready.get(m.provider)?.azure ? 'Azure OpenAI' : undefined),
        inputPerMillion: m.input,
        outputPerMillion: m.output,
      })),
      ...(local?.models ?? []).map((m) => ({ ...m, servedId: m.id })),
    ],
  });
  console.log('Hosted models:', enabled.map((m) => m.label).join(', '));
}
