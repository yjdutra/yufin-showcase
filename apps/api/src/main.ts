// Primeiro de tudo: reexecuta sem as credenciais do preDeploy no ambiente (G1-B3).
import './boot/scrub-env.ts';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';
import { assertLeastPrivilege } from './db/app-role.ts';
import { type DbHandle, openDb } from './db/client.ts';
import { expectedMigrationCount, readMigrationState, runMigrations } from './db/migrate.ts';
import { backfillCategorization } from './services/backfill.ts';
import { categoryDomain } from './services/category-domain.ts';

// Falhas de boot vão para o stderr direto: o transporte do pino (worker) pode não descarregar antes
// do `process.exit`.
function fail(message: string, err?: unknown): never {
  console.error(message, err instanceof Error ? err.message : (err ?? ''));
  process.exit(1);
}

let config: ReturnType<typeof loadConfig>;
try {
  config = loadConfig(process.env);
} catch (err) {
  if (err instanceof ConfigError) fail(err.message);
  throw err;
}

// Credencial do dono e senha do papel do app só servem ao preDeploy (`migrate.ts`). O
// `boot/scrub-env.ts` já reexecutou o processo sem elas; o delete fica como defesa e a config as
// descarta.
delete process.env.MIGRATION_DATABASE_URL;
delete process.env.APP_DB_PASSWORD;
config = { ...config, migrationDatabaseUrl: undefined, appDbPassword: undefined };

let handle: DbHandle;
try {
  handle = await openDb(config);
} catch (err) {
  fail('falha ao abrir o banco:', err);
}

// Produção (sempre Postgres): o banco responde, o papel é o restrito e o schema está em dia.
if (config.env === 'production' && handle.driver === 'pg') {
  try {
    await handle.db.execute(sql`select 1`);
    await assertLeastPrivilege(handle.db);
    const { applied } = await readMigrationState(handle);
    const expected = expectedMigrationCount();
    if (applied < expected) {
      throw new Error(`banco com ${applied} de ${expected} migrations; rode o migrate (preDeploy)`);
    }
  } catch (err) {
    await handle.close();
    fail('verificação do banco falhou:', err);
  }
}

let app: FastifyInstance;
try {
  // PGlite (dev) migra no boot; Postgres migra no preDeploy (Etapa 02) ou via `db:migrate`.
  if (handle.driver === 'pglite') await runMigrations(handle);
  app = await buildApp({ config, db: handle, syncScheduler: true });
  // Lançamentos importados antes das entidades/categorias (migration 0006) ganham entidade e
  // categoria numa operação de sistema. Falha aqui não impede o boot.
  try {
    const filled = await backfillCategorization(handle.db, categoryDomain);
    if (filled) app.log.info(filled, 'backfill de entidades e categorias');
  } catch (err) {
    app.log.error({ err }, 'backfill de entidades e categorias falhou');
  }
  await app.listen({ host: config.host, port: config.port });
} catch (err) {
  await handle.close();
  fail('falha ao iniciar:', err);
}

let closing = false;
async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (closing) return;
  closing = true;
  app.log.info({ signal }, 'encerrando');
  try {
    await app.close();
  } finally {
    // Fechar o PGlite evita corromper o diretório de dados (e libera o lock).
    await handle.close();
  }
  process.exit(0);
}
process.once('SIGTERM', (signal) => void shutdown(signal));
process.once('SIGINT', (signal) => void shutdown(signal));
