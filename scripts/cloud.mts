// Hosted-model mode. One process serves the workbench and a loopback adapter.
import type { AddressInfo } from 'node:net';
import { cloudModels, providers, revision } from './cloud-models.mjs';
import { cloudProxy, configuredProviders } from './cloud-proxy.mjs';
import { prepareHermes } from './live.mjs';

export async function launchCloud() {
  const names = [
    ...Object.values(providers).map((p) => p.key as string),
    'GOOGLE_APPLICATION_CREDENTIALS',
    'VERTEX_AI_PROJECT_ID',
    'AZURE_OPENAI_ENDPOINT',
    'AZURE_OPENAI_KEY',
  ];
  const keys = Object.fromEntries(names.map((name) => [name, process.env[name]?.trim()]));
  const ready = configuredProviders(keys);
  const enabled = cloudModels.filter((m) => ready.has(m.provider));
  if (!enabled.length) throw Error(`Copy .env.example to .env and set at least one provider.`);
  // Only the adapter closure keeps the keys from here on.
  for (const name of names) delete process.env[name];
  prepareHermes();
  const server = cloudProxy(keys);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  server.unref();
  const { port } = server.address() as AddressInfo;
  process.env.EVAL_MAX_TOKENS ??= '2048';
  process.env.EVAL_BACKEND = JSON.stringify({
    name: 'Hosted model APIs',
    url: `http://127.0.0.1:${port}/v1`,
    models: enabled.map((m) => ({
      id: m.id,
      servedId: m.id,
      context: m.context,
      revision: revision(m, ready.get(m.provider)?.azure ? 'Azure OpenAI' : undefined),
      inputPerMillion: m.input,
      outputPerMillion: m.output,
    })),
  });
  console.log('Hosted models:', enabled.map((m) => m.label).join(', '));
}
