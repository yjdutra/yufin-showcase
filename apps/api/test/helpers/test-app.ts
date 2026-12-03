import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import type { FastifyInstance } from 'fastify';
import { type AppDeps, buildApp } from '../../src/app.ts';
import { type Config, loadConfig } from '../../src/config.ts';
import { type DbHandle, openDb } from '../../src/db/client.ts';
import { MIGRATIONS_FOLDER, runMigrations } from '../../src/db/migrate.ts';

/** Relógio fixo dos testes: 2026-10-01T02:59:59Z = 30/09/2026 23:59:59 em São Paulo. */
export const FIXED_NOW = new Date('2026-10-01T02:59:59.000Z');

/**
 * Banco PGlite em memória já migrado. Nunca toca `.data/dev` (o `pnpm dev` do Yuri usa esse
 * diretório com lock). Um por arquivo de teste: ~1 s de boot.
 */
export async function createTestDb(): Promise<DbHandle> {
  const handle = await openDb({ database: { driver: 'pglite', dir: null } });
  await runMigrations(handle);
  return handle;
}

/**
 * Fábrica de bancos isolados: migra um PGlite modelo uma vez (~2 s) e entrega cópias com
 * `clone()` (~0,4 s cada). Use quando cada teste precisa de banco limpo (ex.: importações). Quem
 * recebe um banco de `next()` o fecha; `close()` fecha só o modelo.
 */
export async function createTestDbFactory(
  options: {
    /**
     * Dados comuns a todos os testes, gravados uma vez no modelo depois das migrations (ex.:
     * importar as fixtures pela API): cada `next()` já nasce com eles, sem pagar a importação.
     */
    seed?: (handle: DbHandle) => Promise<void>;
  } = {},
): Promise<{
  next(): Promise<DbHandle>;
  close(): Promise<void>;
}> {
  const template = new PGlite();
  await template.waitReady;
  const templateHandle: DbHandle = {
    db: drizzlePglite({ client: template }),
    driver: 'pglite',
    close: () => template.close(),
  };
  await runMigrations(templateHandle);
  if (options.seed) await options.seed(templateHandle);
  return {
    async next() {
      const client = (await template.clone()) as PGlite;
      let closed = false;
      return {
        db: drizzlePglite({ client }),
        driver: 'pglite',
        async close() {
          if (closed) return;
          closed = true;
          await client.close();
        },
      };
    },
    close: () => template.close(),
  };
}

/** `loadConfig` de teste: PGlite em memória, log silencioso, sem `DATABASE_URL`/hash herdados. */
export function testConfig(env: Record<string, string | undefined> = {}): Config {
  return loadConfig({ NODE_ENV: 'test', PGLITE_DIR: 'memory://', ...env });
}

export interface TestApp {
  app: FastifyInstance;
  db: DbHandle;
  config: Config;
  close(): Promise<void>;
}

/**
 * App completo (`buildApp`) sobre PGlite em memória migrado. `env` segue o formato de
 * `process.env` (ex.: `{ WEB_DIST, MCP_TOKEN_SHA256 }`). Não faz `listen`: use `app.inject` ou,
 * para HTTP real, `app.listen({ host: '127.0.0.1', port: 0 })`.
 */
export async function createTestApp(
  options: {
    env?: Record<string, string | undefined>;
    clock?: () => Date;
    extensions?: AppDeps['extensions'];
    db?: DbHandle;
    /** Config pronta (ex.: produção com PGlite); ignora `env`. */
    config?: Config;
    /** Sincronização com o Pluggy injetada (client falso, relógio próprio). */
    sync?: AppDeps['sync'];
  } = {},
): Promise<TestApp> {
  const config = options.config ?? testConfig(options.env);
  const db = options.db ?? (await createTestDb());
  const app = await buildApp({
    config,
    db,
    clock: options.clock ?? (() => FIXED_NOW),
    ...(options.extensions ? { extensions: options.extensions } : {}),
    ...(options.sync ? { sync: options.sync } : {}),
  });
  await app.ready();
  return {
    app,
    db,
    config,
    async close() {
      await app.close();
      if (!options.db) await db.close();
    },
  };
}

/** Migrations esperadas, lidas do journal do Drizzle (não fixa contagem: cresce a cada etapa). */
export function expectedMigrations(): { applied: number; last: string | null } {
  const { entries } = JSON.parse(
    readFileSync(join(MIGRATIONS_FOLDER, 'meta', '_journal.json'), 'utf8'),
  ) as { entries: Array<{ tag: string }> };
  return { applied: entries.length, last: entries.at(-1)?.tag ?? null };
}

/**
 * Config de **produção** válida (PUBLIC_ORIGIN https, hops=1, credenciais web) com o banco trocado
 * para PGlite em memória: exercita cookie `__Host-`, HSTS e CSP de produção sem Postgres.
 */
export function prodTestConfig(env: Record<string, string | undefined>): Config {
  const config = loadConfig({
    NODE_ENV: 'production',
    LOG_LEVEL: 'silent',
    DATABASE_URL: 'postgres://ninguem@127.0.0.1:1/nada',
    MCP_TOKEN_SHA256: 'a'.repeat(64),
    PUBLIC_ORIGIN: 'https://yufin.example',
    TRUST_PROXY_HOPS: '1',
    ...env,
  });
  return { ...config, database: { driver: 'pglite', dir: null } };
}
