// Database access. Uses real Postgres when DATABASE_URL is set (production),
// otherwise an embedded Postgres (PGlite) stored in ./data so the app runs
// with zero setup. Both expose the same tiny interface: query() and tx().
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let impl = null;

export async function initDb() {
  const schema = fs.readFileSync(path.join(here, 'schema.sql'), 'utf8');

  if (config.databaseUrl) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({
      connectionString: config.databaseUrl,
      ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
      max: 10,
    });
    pool.on('error', (err) => console.error('[db] idle client error', err));
    impl = {
      kind: 'postgres',
      query: (text, params) => pool.query(text, params),
      exec: (text) => pool.query(text),
      async tx(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await fn({ query: (t, p) => client.query(t, p) });
          await client.query('COMMIT');
          return result;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const inMemory = config.pgliteDir.startsWith('memory://');
    if (!inMemory) {
      fs.mkdirSync(config.pgliteDir, { recursive: true });
      acquireLock(`${config.pgliteDir}.lock`);
    }
    const db = new PGlite(config.pgliteDir);
    await db.waitReady;
    impl = {
      kind: 'pglite',
      query: (text, params) => db.query(text, params),
      exec: (text) => db.exec(text),
      tx: (fn) => db.transaction((t) => fn({ query: (q, p) => t.query(q, p) })),
      close: () => db.close(),
    };
  }

  await impl.exec(schema);
  console.log(`[db] ready (${impl.kind})`);
}

// The embedded database is single-process. Two servers opening the same
// directory corrupts it, so refuse to start if another live process holds it.
function acquireLock(lockPath) {
  try {
    const pid = Number(fs.readFileSync(lockPath, 'utf8'));
    if (pid && pid !== process.pid) {
      try {
        process.kill(pid, 0);
        throw new Error(`Another Peer server (pid ${pid}) is already using ${config.pgliteDir}. Stop it first, or set DATABASE_URL.`);
      } catch (err) {
        if (err.code !== 'ESRCH') throw err; // EPERM = alive but not ours; ESRCH = stale lock
      }
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  fs.writeFileSync(lockPath, String(process.pid));
  const release = () => {
    try { if (fs.readFileSync(lockPath, 'utf8') === String(process.pid)) fs.unlinkSync(lockPath); } catch { /* already gone */ }
  };
  process.on('exit', release);
}

export const db = {
  query: (text, params = []) => impl.query(text, params),
  tx: (fn) => impl.tx(fn),
  one: async (text, params = []) => (await impl.query(text, params)).rows[0] ?? null,
  many: async (text, params = []) => (await impl.query(text, params)).rows,
  close: () => impl?.close(),
};
