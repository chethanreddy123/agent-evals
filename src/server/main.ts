import 'reflect-metadata';
import { createApplication } from './app.js';
import { Settings } from './settings.js';
import { Store, recordedEvidence } from './store.js';
import { Hermes } from './hermes.js';
import { Coordinator } from './coordinator.js';

process.umask(0o077);
const settings = new Settings();
const store = new Store(settings.data, recordedEvidence());
const coordinator = new Coordinator(settings, store, new Hermes(settings));
try {
  const app = await createApplication(coordinator, settings.port, settings.shared);
  app.enableShutdownHooks(['SIGINT', 'SIGTERM']);
  await app.listen(settings.port, settings.bind);
  console.log(`Agent Evals → ${settings.shared?.origin ?? `http://127.0.0.1:${settings.port}`}`);
} catch (e) {
  store.close();
  throw e;
}
