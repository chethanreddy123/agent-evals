import 'reflect-metadata';
import { createApplication } from './app.js';
import { Settings } from './settings.js';
import { openStore, recordedEvidence } from './store.js';
import { Hermes } from './hermes.js';
import { Coordinator } from './coordinator.js';

process.umask(0o077);
const settings = new Settings();
// From here on only the settings hold the database password.
delete process.env.DATABASE_URL;
const store = await openStore(settings, recordedEvidence());
const coordinator = new Coordinator(settings, store, new Hermes(settings));
try {
  const app = await createApplication(coordinator, settings.port, settings.shared);
  app.enableShutdownHooks(['SIGINT', 'SIGTERM']);
  await app.listen(settings.port, settings.bind);
  console.log(`Agent Evals → ${settings.shared?.origin ?? `http://127.0.0.1:${settings.port}`}`);
} catch (e) {
  // Gives back anything it already took from the queue.
  await coordinator.onApplicationShutdown();
  throw e;
}
