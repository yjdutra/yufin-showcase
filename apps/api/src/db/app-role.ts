import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import type { Db } from './client.ts';

/**
 * Papel com que o app conecta em produção (ADR 0011): só DML em `public` e leitura do controle de
 * migrations. Sem CREATE, TRUNCATE ou TRIGGER e sem ser dono de nada; por isso não consegue
 * `ALTER TABLE ... DISABLE TRIGGER` nem `TRUNCATE` (fecha o resíduo A3 do ADR 0006).
 */
export const APP_ROLE = 'yufin_app';

/** Mesmo formato exigido de `APP_DB_PASSWORD` na config (`openssl rand -hex 32`). */
const APP_PASSWORD = /^[0-9a-f]{64}$/;
const SCRAM_ITERATIONS = 4096;
const LOGIN_TIMEOUT_MS = 10_000;

export interface EnsureAppRoleOptions {
  /** Senha do `yufin_app` (64 hex). Nunca entra em SQL nem em log em texto puro. */
  password: string;
  /** URL do dono (`MIGRATION_DATABASE_URL`). Host, porta, banco e parâmetros são reaproveitados no teste de login do `yufin_app`. */
  ownerUrl: string;
}

export interface EnsureAppRoleResult {
  /** O papel não existia e foi criado nesta execução. */
  created: boolean;
  /** A senha foi (re)definida porque o login com ela falhou. */
  passwordSet: boolean;
}

// Comandos idempotentes rodados como dono, numa transação. Sem interpolação de entrada externa.
const GRANTS = [
  `DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
    CREATE ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`,
  // Reaplica os atributos: corrige deriva se alguém alterou o papel à mão.
  `ALTER ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`,
  `DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO ${APP_ROLE}', current_database()); END $$`,
  'REVOKE CREATE ON SCHEMA public FROM PUBLIC',
  `GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`,
  `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${APP_ROLE}`,
  `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${APP_ROLE}`,
  `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${APP_ROLE}`,
  `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${APP_ROLE}`,
  // audit_log é append-only: o trigger já barra UPDATE/DELETE; sem o privilégio, nem chega lá.
  `REVOKE UPDATE, DELETE ON audit_log FROM ${APP_ROLE}`,
  `GRANT USAGE ON SCHEMA drizzle TO ${APP_ROLE}`,
  `GRANT SELECT ON drizzle.__drizzle_migrations TO ${APP_ROLE}`,
  'REVOKE EXECUTE ON FUNCTION yufin_attach_audit(regclass, text) FROM PUBLIC',
];

/**
 * Cria/ajusta o papel `yufin_app` (ADR 0011, plano A.2). Idempotente: roda a cada deploy, depois das
 * migrations, conectado como dono. A senha só é redefinida quando o login com ela falha, e vai ao
 * servidor já como verificador SCRAM (o texto puro não aparece em log do Postgres).
 */
export async function ensureAppRole(
  ownerDb: Db,
  options: EnsureAppRoleOptions,
): Promise<EnsureAppRoleResult> {
  if (!APP_PASSWORD.test(options.password)) {
    throw new Error('APP_DB_PASSWORD precisa ter 64 caracteres hex minúsculos');
  }
  const appUrl = appLoginUrl(options.ownerUrl, options.password);

  const existed = await ownerDb.transaction(async (tx) => {
    const res = (await tx.execute(
      sql`select exists(select 1 from pg_roles where rolname = ${APP_ROLE}) as existed`,
    )) as unknown as { rows: Array<{ existed: boolean }> };
    for (const statement of GRANTS) await tx.execute(sql.raw(statement));
    return res.rows[0]?.existed === true;
  });

  if ((await tryLogin(appUrl)) === null) return { created: !existed, passwordSet: false };

  const verifier = scramVerifier(options.password);
  await ownerDb.execute(sql.raw(`ALTER ROLE ${APP_ROLE} PASSWORD '${verifier}'`));

  const failure = await tryLogin(appUrl);
  if (failure !== null) {
    throw new Error(
      `${APP_ROLE} não conseguiu conectar depois de definir a senha (código ${failure}); confira pg_hba e a rede`,
    );
  }
  return { created: !existed, passwordSet: true };
}

/** URL do dono com usuário e senha trocados pelos do `yufin_app`. */
function appLoginUrl(ownerUrl: string, password: string): string {
  const url = new URL(ownerUrl);
  url.username = APP_ROLE;
  url.password = password;
  return url.toString();
}

/** `null` se o login funciona; senão o código do erro (SQLSTATE ou errno), nunca a mensagem crua. */
async function tryLogin(connectionString: string): Promise<string | null> {
  const client = new pg.Client({ connectionString, connectionTimeoutMillis: LOGIN_TIMEOUT_MS });
  // Erro de socket depois do connect não pode derrubar o processo.
  client.on('error', () => {});
  try {
    await client.connect();
    await client.query('select 1');
    return null;
  } catch (err) {
    return String((err as { code?: unknown }).code ?? 'desconhecido');
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * Verificador SCRAM-SHA-256 no formato do `pg_authid` (RFC 5802/7677). A senha é hex ASCII, então o
 * SASLprep não altera nada. A saída só tem base64, `$` e `:`: segura dentro de literal SQL.
 */
export function scramVerifier(password: string, salt: Buffer = randomBytes(16)): string {
  const salted = pbkdf2Sync(password, salt, SCRAM_ITERATIONS, 32, 'sha256');
  const clientKey = createHmac('sha256', salted).update('Client Key').digest();
  const storedKey = createHash('sha256').update(clientKey).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  const verifier = `SCRAM-SHA-256$${SCRAM_ITERATIONS}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
  if (!/^SCRAM-SHA-256\$\d+:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/.test(verifier)) {
    throw new Error('verificador SCRAM inesperado');
  }
  return verifier;
}

export class LeastPrivilegeError extends Error {
  override readonly name = 'LeastPrivilegeError';
}

interface PrivilegeReport {
  role: string;
  powerful_roles: string[];
  owned: string[];
  dangerous: string[];
  can_create_schema: boolean;
  can_create_in_public: boolean;
  has_audit_log: boolean;
}

/**
 * Asserção de boot em produção (ADR 0011): o papel atual não pode ter (nem herdar por pertencer a
 * outro papel) superusuário, BYPASSRLS, CREATEROLE ou REPLICATION; nem ser dono de objeto em
 * `public`; nem ter TRUNCATE/TRIGGER em tabela de `public` (inclui `audit_log`); nem CREATE no banco
 * ou em `public`. Lança `LeastPrivilegeError` listando as violações.
 */
export async function assertLeastPrivilege(appDb: Db): Promise<void> {
  const res = (await appDb.execute(sql`
    select
      current_user::text as role,
      array(
        select r.rolname::text from pg_roles r
        where (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolreplication)
          and pg_has_role(current_user, r.oid, 'MEMBER')
        order by 1
      ) as powerful_roles,
      array(
        select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind not in ('i', 'I')
          and pg_has_role(current_user, c.relowner, 'MEMBER')
        order by 1
      ) as owned,
      array(
        select c.relname::text from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p')
          and has_table_privilege(current_user, c.oid, 'TRUNCATE, TRIGGER')
        order by 1
      ) as dangerous,
      has_database_privilege(current_user, current_database(), 'CREATE') as can_create_schema,
      has_schema_privilege(current_user, 'public', 'CREATE') as can_create_in_public,
      to_regclass('public.audit_log') is not null as has_audit_log
  `)) as unknown as { rows: PrivilegeReport[] };
  const r = res.rows[0];
  if (r === undefined) throw new LeastPrivilegeError('consulta de privilégios não retornou linha');

  const problems: string[] = [];
  if (r.powerful_roles.length > 0) {
    problems.push(
      `superusuário/BYPASSRLS/CREATEROLE/REPLICATION via ${r.powerful_roles.join(', ')}`,
    );
  }
  if (r.owned.length > 0) problems.push(`dono (direto ou herdado) de ${r.owned.join(', ')}`);
  if (r.dangerous.length > 0) problems.push(`TRUNCATE/TRIGGER em ${r.dangerous.join(', ')}`);
  if (r.can_create_schema) problems.push('CREATE no banco');
  if (r.can_create_in_public) problems.push('CREATE no schema public');
  if (!r.has_audit_log) problems.push('tabela audit_log ausente (migrations não aplicadas?)');
  if (problems.length > 0) {
    throw new LeastPrivilegeError(
      `papel do banco "${r.role}" tem privilégio demais para o app: ${problems.join('; ')}`,
    );
  }
}
