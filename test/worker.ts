// One evaluation server without HTTP, started as its own process so a test can kill it.
// Usage: node worker.js <database URL> <lease ms>
process.env.EVAL_LOG = 'off';
import 'reflect-metadata';
import { openStore } from '../src/server/store.js';
import { Coordinator } from '../src/server/coordinator.js';
import { standIn, testSettings } from './stand-in.js';

const store = await openStore(
  { data: '', databaseUrl: process.argv[2]! },
  [],
  Number(process.argv[3]),
);
new Coordinator(testSettings(), store, standIn({ ms: 60 }));
