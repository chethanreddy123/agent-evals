// Copies the SQLite database while the app is running, then checks the copy.
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

process.umask(0o077);
if (process.env.DATABASE_URL)
  throw Error('This server keeps its data in Postgres. Use pg_dump. See docs/operations.md.');
const source = join(resolve(process.env.EVAL_DATA ?? '.local/data'), 'runs.sqlite');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = resolve(process.argv[2] ?? `.local/backups/runs-${stamp}.sqlite`);
if (!existsSync(source)) throw Error(`No data found at ${source}. Set EVAL_DATA.`);
if (existsSync(target)) throw Error(`${target} already exists. Choose another name.`);
mkdirSync(dirname(target), { recursive: true });
const live = new DatabaseSync(source, { readOnly: true });
live.prepare('VACUUM INTO ?').run(target);
live.close();
const copy = new DatabaseSync(target, { readOnly: true });
const check = copy.prepare('PRAGMA integrity_check').get()!.integrity_check;
const { n } = copy.prepare('SELECT count(*) AS n FROM experiments').get() as { n: number };
copy.close();
if (check !== 'ok') throw Error('The copy failed its integrity check. Do not rely on it.');
console.log(`Saved ${n} experiments to ${target}`);
