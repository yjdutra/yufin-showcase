import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import type { PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate as migratePglite } from 'drizzle-orm/pglite/migrator';
import { loadConfig } from '../config.ts';
import { APP_ROLE, ensureAppRole } from './app-role.ts';
import { type DbHandle, openDb } from './client.ts';

export const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** Aplica as migrations pendentes de `apps/api/drizzle` (pg ou PGlite). */
export async function runMigrations(handle: DbHandle): Promise<void> {
  const options = { migrationsFolder: MIGRATIONS_FOLDER };
  if (handle.driver === 'pg') {
    await migratePg(handle.db as NodePgDatabase, options);
  } else {
    await migratePglite(handle.db as PgliteDatabase, options);
  }
}

export interface MigrationState {
  applied: number;
  /** Tag da última migration aplicada (ex.: `0001_audit`), ou `null` se nenhuma. */
  last: string | null;
}

interface JournalEntry {
  idx: number;
  when: number;
  tag: string;
}

let journalCache: JournalEntry[] | undefined;

function journal(): JournalEntry[] {
  journalCache ??= (
    JSON.parse(readFileSync(`${MIGRATIONS_FOLDER}/meta/_journal.json`, 'utf8')) as {
      entries: JournalEntry[];
    }
  ).entries;
  return journalCache;
}

/** Quantidade de migrations em `_journal.json` (o que o código espera ver aplicado). */
export function expectedMigrationCount(): number {
  return journal().length;
}

/** Lê a tabela de controle do migrator do Drizzle (`drizzle.__drizzle_migrations`). */
export async function readMigrationState(handle: DbHandle): Promise<MigrationState> {
  const result = (await handle.db.execute(
    sql`select count(*)::int as applied, max(created_at) as last_when from drizzle.__drizzle_migrations`,
  )) as unknown as { rows: Array<{ applied: number | string; last_when: number | string | null }> };
  const row = result.rows[0];
  const applied = Number(row?.applied ?? 0);
  if (applied === 0 || row?.last_when == null) return { applied, last: null };
  const lastWhen = Number(row.last_when);
  const entry = journal().find((e) => e.when === lastWhen);
  return { applied, last: entry?.tag ?? null };
}

// CLI: `pnpm --filter @yufin/api db:migrate` e preDeploy do Railway (ADR 0011).
// Conecta como dono via MIGRATION_DATABASE_URL (senão DATABASE_URL/PGlite, em dev), aplica as
// migrations e, com Postgres e APP_DB_PASSWORD, garante o papel restrito do app. Nada de URL ou
// senha no log.
if (import.meta.main) {
  const config = loadConfig(process.env);
  if (
    config.env === 'production' &&
    (config.migrationDatabaseUrl === undefined || config.appDbPassword === undefined)
  ) {
    console.error(
      'em produção, MIGRATION_DATABASE_URL e APP_DB_PASSWORD são obrigatórias para migrar (ADR 0011)',
    );
    process.exit(1);
  }
  const ownerUrl =
    config.migrationDatabaseUrl ??
    (config.database.driver === 'pg' ? config.database.url : undefined);
  const handle = await openDb(
    ownerUrl === undefined ? config : { database: { driver: 'pg', url: ownerUrl } },
  );
  try {
    await runMigrations(handle);
    const state = await readMigrationState(handle);
    console.log(
      `migrations aplicadas (${handle.driver}): ${state.applied}, última: ${state.last ?? '-'}`,
    );
    if (config.appDbPassword !== undefined) {
      if (ownerUrl === undefined) {
        console.warn(`APP_DB_PASSWORD ignorada: o papel ${APP_ROLE} só existe com Postgres`);
      } else {
        const role = await ensureAppRole(handle.db, {
          password: config.appDbPassword,
          ownerUrl,
        });
        console.log(
          `papel ${APP_ROLE}: ${role.created ? 'criado' : 'existente'}, senha ${role.passwordSet ? 'definida' : 'inalterada'}, privilégios reaplicados`,
        );
      }
    }
  } finally {
    await handle.close();
  }
}
