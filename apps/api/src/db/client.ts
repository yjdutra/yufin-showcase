import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import pg from 'pg';
import type { DatabaseConfig } from '../config.ts';

/**
 * Banco da aplicação, comum a pg e PGlite. Só o query builder core (sem Relational Query Builder,
 * ADR 0005): por isso o schema não é passado ao `drizzle()`.
 */
export type Db = PgDatabase<PgQueryResultHKT>;

/** Transação recebida por `db.transaction(fn)`. */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type DbDriver = 'pg' | 'pglite';

export interface DbHandle {
  db: Db;
  driver: DbDriver;
  /** Encerra o pool (pg) ou fecha o PGlite (evita corromper o diretório). Idempotente. */
  close(): Promise<void>;
}

/** `pg` quando há `DATABASE_URL`; senão PGlite em `PGLITE_DIR` (ou em memória). */
export async function openDb(config: { database: DatabaseConfig }): Promise<DbHandle> {
  const cfg = config.database;

  if (cfg.driver === 'pg') {
    const pool = new pg.Pool({ connectionString: cfg.url, max: 10 });
    return {
      db: drizzlePg({ client: pool }),
      driver: 'pg',
      close: once(() => pool.end()),
    };
  }

  if (cfg.dir === null) {
    const client = new PGlite();
    await client.waitReady;
    return { db: drizzlePglite({ client }), driver: 'pglite', close: once(() => client.close()) };
  }

  mkdirSync(cfg.dir, { recursive: true });
  const releaseLock = lockPgliteDir(cfg.dir);
  try {
    const client = new PGlite(cfg.dir);
    await client.waitReady;
    return {
      db: drizzlePglite({ client }),
      driver: 'pglite',
      close: once(async () => {
        try {
          await client.close();
        } finally {
          releaseLock();
        }
      }),
    };
  } catch (err) {
    releaseLock();
    throw err;
  }
}

/**
 * O PGlite não protege o diretório contra dois processos (ex.: `pnpm dev` + `db:migrate`), o que
 * corrompe os dados. Lock por arquivo com o PID; lock de processo morto é tomado.
 */
export function lockPgliteDir(dir: string): () => void {
  const lockPath = `${dir}.lock`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(lockPath, 'wx');
      writeFileSync(fd, String(process.pid));
      closeSync(fd);
      return () => rmSync(lockPath, { force: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const pid = Number.parseInt(readFileSync(lockPath, 'utf8'), 10);
      if (Number.isInteger(pid) && pid !== process.pid && isAlive(pid)) {
        throw new Error(
          `PGlite em uso pelo processo ${pid} (${lockPath}). Pare o outro processo antes.`,
        );
      }
      rmSync(lockPath, { force: true });
    }
  }
  throw new Error(`não foi possível obter o lock ${lockPath}`);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function once(fn: () => Promise<void>): () => Promise<void> {
  let pending: Promise<void> | undefined;
  return () => {
    pending ??= fn();
    return pending;
  };
}
