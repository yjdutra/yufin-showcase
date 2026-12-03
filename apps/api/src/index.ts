// Superfície do pacote para scripts e testes. `http/internal-caller.ts` fica de fora de propósito
// (ADR 0008): o caller interno só nasce dentro da API.
export { type AppDeps, buildApp, type ResolvedAppDeps } from './app.ts';
export type { Caller } from './caller.ts';
export { type Config, ConfigError, loadConfig, PGLITE_MEMORY } from './config.ts';
export {
  APP_ROLE,
  assertLeastPrivilege,
  ensureAppRole,
  LeastPrivilegeError,
} from './db/app-role.ts';
export { type Db, type DbHandle, openDb, type Tx } from './db/client.ts';
export { newId } from './db/ids.ts';
export { expectedMigrationCount, readMigrationState, runMigrations } from './db/migrate.ts';
export * as schema from './db/schema/index.ts';
export { type OperationMeta, withOperation } from './db/with-operation.ts';
export { ErrorCode } from './http/error-handler.ts';
