import { rmSync } from 'node:fs';
import { loadConfig } from '../config.ts';
import { lockPgliteDir, openDb } from './client.ts';
import { readMigrationState, runMigrations } from './migrate.ts';

// CLI: `pnpm --filter @yufin/api db:reset`. Apaga o banco PGlite local e migra do zero.
// Recusa Postgres (DATABASE_URL) e produção: reset de banco real não é operação de rotina.
// Pare o `pnpm dev` antes (o PGlite não aceita dois processos no mesmo diretório).
const config = loadConfig(process.env);

if (config.env === 'production' || config.database.driver !== 'pglite') {
  console.error('db:reset só funciona com PGlite local (sem DATABASE_URL e fora de produção).');
  process.exit(1);
}

if (config.database.dir !== null) {
  const release = lockPgliteDir(config.database.dir);
  try {
    rmSync(config.database.dir, { recursive: true, force: true });
  } finally {
    release();
  }
  console.log(`removido: ${config.database.dir}`);
}

const handle = await openDb(config);
try {
  await runMigrations(handle);
  const state = await readMigrationState(handle);
  console.log(`migrations aplicadas: ${state.applied}, última: ${state.last ?? '-'}`);
} finally {
  await handle.close();
}
