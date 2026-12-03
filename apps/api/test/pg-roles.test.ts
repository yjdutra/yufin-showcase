import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  APP_ROLE,
  assertLeastPrivilege,
  ensureAppRole,
  LeastPrivilegeError,
} from '../src/db/app-role.ts';
import { type DbHandle, openDb } from '../src/db/client.ts';
import { readMigrationState, runMigrations } from '../src/db/migrate.ts';
import { settings } from '../src/db/schema/index.ts';
import { withOperation } from '../src/db/with-operation.ts';
import { expectedMigrations } from './helpers/test-app.ts';

// Papéis do Postgres (ADR 0011) contra um Postgres REAL descartável: o PGlite não tem papéis nem
// pg_hba. OPT-IN (`E2E_PG=1`, ou `pnpm --filter @yufin/api test:pg`): exige Docker e a imagem
// postgres:17, então fica fora do `test:etapa`/`test:full` (estratégia de testes: nada de Docker
// obrigatório). Rodar antes de deploy que mexa em migrations, app-role.ts ou main.ts.
// Senhas aleatórias geradas aqui; o container (porta aleatória em 127.0.0.1) é removido no fim.

const enabled = process.env.E2E_PG === '1';
const IMAGE = process.env.E2E_PG_IMAGE ?? 'postgres:17';

let container = '';
let ownerUrl = '';
let owner: DbHandle;
let app: DbHandle | undefined;
const appPassword = randomBytes(32).toString('hex');

function docker(args: string[]): string {
  const r = spawnSync('docker', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`docker ${args[0]} falhou: ${r.stderr}`);
  return r.stdout.trim();
}

async function waitForPostgres(url: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  for (;;) {
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 1000 });
    client.on('error', () => {});
    try {
      await client.connect();
      await client.query('select 1');
      return;
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await new Promise((r) => setTimeout(r, 300));
    } finally {
      await client.end().catch(() => {});
    }
  }
}

function appUrl(password = appPassword): string {
  const url = new URL(ownerUrl);
  url.username = APP_ROLE;
  url.password = password;
  return url.toString();
}

/** SQLSTATE (ou código YFxxx do trigger) do erro do driver. */
function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e.cause?.code ?? e.code;
}

describe.skipIf(!enabled)('papel yufin_app em Postgres real (E2E_PG=1)', () => {
  beforeAll(async () => {
    const ownerPassword = randomBytes(24).toString('hex');
    container = docker([
      'run',
      '-d',
      '--rm',
      '-e',
      `POSTGRES_PASSWORD=${ownerPassword}`,
      '-p',
      '127.0.0.1::5432',
      IMAGE,
    ]);
    const port = docker(['port', container, '5432/tcp']).split('\n')[0]?.split(':').at(-1);
    ownerUrl = `postgres://postgres:${ownerPassword}@127.0.0.1:${port}/postgres`;
    await waitForPostgres(ownerUrl);
    owner = await openDb({ database: { driver: 'pg', url: ownerUrl } });
    await runMigrations(owner);
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await owner?.close();
    if (container) spawnSync('docker', ['rm', '-f', container]);
  });

  it('ensureAppRole é idempotente: cria → inalterado → troca senha → inalterado', async () => {
    expect(await ensureAppRole(owner.db, { password: appPassword, ownerUrl })).toEqual({
      created: true,
      passwordSet: true,
    });
    expect(await ensureAppRole(owner.db, { password: appPassword, ownerUrl })).toEqual({
      created: false,
      passwordSet: false,
    });
    const other = randomBytes(32).toString('hex');
    expect(await ensureAppRole(owner.db, { password: other, ownerUrl })).toEqual({
      created: false,
      passwordSet: true,
    });
    expect(await ensureAppRole(owner.db, { password: appPassword, ownerUrl })).toEqual({
      created: false,
      passwordSet: true,
    });
    await expect(ensureAppRole(owner.db, { password: 'curta', ownerUrl })).rejects.toThrow(
      /64 caracteres/,
    );
  }, 30_000);

  it('a senha vai como verificador SCRAM: pg_authid guarda SCRAM-SHA-256', async () => {
    const res = (await owner.db.execute(
      sql`select rolpassword like 'SCRAM-SHA-256$4096:%' as scram, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls from pg_authid where rolname = ${APP_ROLE}`,
    )) as unknown as { rows: Array<Record<string, boolean>> };
    expect(res.rows[0]).toEqual({
      scram: true,
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolreplication: false,
      rolbypassrls: false,
    });
  });

  it('assertLeastPrivilege passa como yufin_app e falha como postgres', async () => {
    app = await openDb({ database: { driver: 'pg', url: appUrl() } });
    await expect(assertLeastPrivilege(app.db)).resolves.toBeUndefined();
    await expect(assertLeastPrivilege(owner.db)).rejects.toBeInstanceOf(LeastPrivilegeError);
    expect(await readMigrationState(app)).toEqual(expectedMigrations());
  });

  it('yufin_app faz DML auditado via withOperation', async () => {
    if (!app) throw new Error('sem conexão do app');
    const key = `qa-${Date.now()}`;
    const { operationId } = await withOperation(
      app.db,
      { channel: 'system', actor: 'qa' },
      { action: 'qa.pg-roles' },
      (tx) => tx.insert(settings).values({ key, value: { ok: true } }),
    );
    const res = (await app.db.execute(
      sql`select count(*)::int as n from audit_log where op_id = ${operationId}`,
    )) as unknown as { rows: Array<{ n: number }> };
    expect(res.rows[0]?.n).toBe(1);
  });

  it.each([
    ['TRUNCATE settings', '42501'],
    ['TRUNCATE audit_log', '42501'],
    ['ALTER TABLE audit_log DISABLE TRIGGER ALL', '42501'],
    ['ALTER TABLE settings DISABLE TRIGGER audit_row', '42501'],
    ['SET session_replication_role = replica', '42501'],
    ["UPDATE audit_log SET table_name = 'x'", '42501'],
    ['DELETE FROM audit_log', '42501'],
    ['DROP TABLE settings', '42501'],
    ['CREATE TABLE public.qa_x (id int)', '42501'],
    ['CREATE SCHEMA qa_s', '42501'],
    ["SELECT yufin_attach_audit('settings')", '42501'],
    ['ALTER ROLE yufin_app BYPASSRLS', '42501'],
    ['SET ROLE postgres', '42501'],
    ["INSERT INTO drizzle.__drizzle_migrations(hash, created_at) VALUES ('x', 1)", '42501'],
    ['DELETE FROM operations', 'YF002'],
    ["INSERT INTO settings(key, value) VALUES ('sem-op', '1')", 'YF001'],
  ])('negado como yufin_app: %s → %s', async (statement, code) => {
    if (!app) throw new Error('sem conexão do app');
    const err = await app.db.execute(sql.raw(statement)).then(
      () => null,
      (e: unknown) => e,
    );
    expect(pgCode(err)).toBe(code);
  });
});
