// Production entry. Runs an existing build and never installs or compiles.
// Hosted models are connected when at least one provider is configured.
import { providers } from './cloud-models.mjs';

process.umask(0o077);
const names = [...Object.values(providers).map((p) => p.key), 'GOOGLE_APPLICATION_CREDENTIALS'];
if (!process.env.EVAL_BACKEND && names.some((name) => process.env[name]?.trim())) {
  const { launchCloud } = await import('./cloud.mjs');
  await launchCloud();
}
await import('../src/server/main.js');
