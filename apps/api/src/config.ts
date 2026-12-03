import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { PHC_MIN_MEMORY_KIB, PHC_MIN_PASSES, type PhcHash, parsePhc } from './auth/password.ts';
import { credentialFingerprint } from './auth/session-policy.ts';

/** Raiz do monorepo (apps/api/src → ../../..). Caminhos relativos no env partem daqui. */
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** Valor especial de `PGLITE_DIR` para banco em memória (testes). */
export const PGLITE_MEMORY = 'memory://';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
const DEFAULT_ALLOWED_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const SHA256_HEX = /^[0-9a-f]{64}$/;
/** Ids do Pluggy (UUID na prática). Só caracteres seguros: o item id entra no caminho da URL. */
const PLUGGY_ID = /^[A-Za-z0-9-]{8,128}$/;
const PLUGGY_KEYS = ['PLUGGY_CLIENT_ID', 'PLUGGY_CLIENT_SECRET', 'PLUGGY_ITEM_ID'] as const;

const csv = (value: string) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
    LOG_LEVEL: z.enum(LOG_LEVELS).optional(),
    DATABASE_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\//, 'precisa ser uma URL postgres:// ou postgresql://')
      .optional(),
    PGLITE_DIR: z.string().min(1).optional(),
    MCP_TOKEN_SHA256: z
      .string()
      .transform((value) => csv(value).map((hash) => hash.toLowerCase()))
      .pipe(
        z
          .array(z.string().regex(SHA256_HEX, 'cada hash precisa ter 64 caracteres hex'))
          .min(1)
          .max(2, 'no máximo 2 hashes (rotação)'),
      )
      .optional(),
    PUBLIC_ORIGIN: z
      .url({ protocol: /^https?$/ })
      .refine(
        isBareOrigin,
        'precisa ser só a origem (esquema://host[:porta]), sem caminho nem credencial',
      )
      .optional(),
    ALLOWED_HOSTS: z
      .string()
      .transform(csv)
      .pipe(z.array(z.string().min(1)).min(1))
      .optional(),
    WEB_DIST: z.string().min(1).optional(),
    RAILWAY_GIT_COMMIT_SHA: z.string().min(1).optional(),
    /** Só lida como guarda: presente = rodando no Railway (exige NODE_ENV=production). */
    RAILWAY_ENVIRONMENT_ID: z.string().min(1).optional(),
    WEB_PASSWORD_HASH: z
      .string()
      .refine(
        (value) => parsePhc(value) !== null,
        `precisa ser argon2id PHC ($argon2id$v=19$m=…,t=…,p=…$salt$hash) com m ≥ ${PHC_MIN_MEMORY_KIB} e t ≥ ${PHC_MIN_PASSES}`,
      )
      .optional(),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(3).optional(),
    MIGRATION_DATABASE_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\//, 'precisa ser uma URL postgres:// ou postgresql://')
      .optional(),
    APP_DB_PASSWORD: z
      .string()
      .regex(/^[0-9a-f]{64}$/, 'precisa ter 64 caracteres hex minúsculos (openssl rand -hex 32)')
      .optional(),
    /** Sincronização com o MeuPluggy (ADR 0017): as 3 juntas ou nenhuma. */
    PLUGGY_CLIENT_ID: z
      .string()
      .regex(PLUGGY_ID, 'precisa ser o Client ID do Pluggy (letras, dígitos e hífen)')
      .optional(),
    PLUGGY_CLIENT_SECRET: z
      .string()
      .min(16, 'curto demais para um Client Secret do Pluggy')
      .max(256)
      .optional(),
    PLUGGY_ITEM_ID: z
      .string()
      .regex(PLUGGY_ID, 'precisa ser o id do item (letras, dígitos e hífen)')
      .optional(),
  })
  .superRefine((env, ctx) => {
    const pluggySet = PLUGGY_KEYS.filter((key) => env[key] !== undefined);
    if (pluggySet.length > 0 && pluggySet.length < PLUGGY_KEYS.length) {
      for (const key of PLUGGY_KEYS) {
        if (env[key] === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message:
              'as 3 variáveis PLUGGY_* vão juntas (ou nenhuma, para desligar a sincronização)',
          });
        }
      }
    }
    // Guarda: no Railway a imagem fixa NODE_ENV=production; outro valor ali é erro de deploy.
    if (env.RAILWAY_ENVIRONMENT_ID !== undefined && env.NODE_ENV !== 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['NODE_ENV'],
        message: 'precisa ser production quando RAILWAY_ENVIRONMENT_ID está presente',
      });
    }
    if (env.NODE_ENV !== 'production') return;
    const required = [
      'DATABASE_URL',
      'MCP_TOKEN_SHA256',
      'PUBLIC_ORIGIN',
      'WEB_PASSWORD_HASH',
      'TRUST_PROXY_HOPS',
    ] as const;
    for (const key of required) {
      if (env[key] === undefined) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'obrigatória em produção' });
      }
    }
    if (env.PUBLIC_ORIGIN !== undefined && !env.PUBLIC_ORIGIN.startsWith('https://')) {
      ctx.addIssue({
        code: 'custom',
        path: ['PUBLIC_ORIGIN'],
        message: 'precisa ser https em produção',
      });
    }
  });

/** `new URL(v).origin === v`: sem caminho (nem `/` final), query, fragmento ou credencial. */
function isBareOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === value && url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

type EnvKey = keyof z.input<typeof EnvSchema>;
const ENV_KEYS = Object.keys(EnvSchema.shape) as EnvKey[];

export type NodeEnv = 'development' | 'test' | 'production';
export type LogLevel = (typeof LOG_LEVELS)[number];

export type DatabaseConfig =
  | { driver: 'pg'; url: string }
  /** `dir: null` = PGlite em memória. */
  | { driver: 'pglite'; dir: string | null };

/** Credencial do login web (só senha). Ausente → `/api/auth/login` responde 503. */
export interface WebAuthConfig {
  passwordHash: PhcHash;
  /** 16 hex de sha256 do hash PHC: muda quando a senha muda. */
  credentialFp: string;
}

/**
 * Credenciais do MeuPluggy (ADR 0017). Ausente → sincronização desligada. O segredo nunca vai a
 * log, erro, resposta nem `audit_log`.
 */
export interface PluggyConfig {
  clientId: string;
  clientSecret: string;
  itemId: string;
}

export interface Config {
  env: NodeEnv;
  host: string;
  port: number;
  logLevel: LogLevel;
  database: DatabaseConfig;
  /** Hashes SHA-256 (hex minúsculo) aceitos no Bearer do `/mcp`. Vazio → `/mcp` responde 503. */
  mcpTokenHashes: string[];
  publicOrigin: string | undefined;
  /** Hostnames aceitos no header `Host` do `/mcp`. */
  allowedHosts: string[];
  /** Pasta do build da web (absoluta). Ausente → a SPA não é servida. */
  webDist: string | undefined;
  commit: string | undefined;
  webAuth: WebAuthConfig | null;
  /** Saltos de proxy confiáveis para `X-Forwarded-For` (0 = nenhum; Railway = 1). */
  trustProxyHops: number;
  /** Só o CLI de migrate usa (T9): conexão do dono e senha do papel `yufin_app`. */
  migrationDatabaseUrl: string | undefined;
  appDbPassword: string | undefined;
  /** Sincronização com o MeuPluggy; `null` = desligada. */
  pluggy: PluggyConfig | null;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/**
 * Valida o ambiente e produz a configuração. Pura: não lê `process.env` nem o disco. Strings vazias
 * contam como ausentes. A mensagem de erro cita só as chaves, nunca os valores (podem ser segredos).
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const input: Partial<Record<EnvKey, string>> = {};
  for (const key of ENV_KEYS) {
    const value = env[key]?.trim();
    if (value) input[key] = value;
  }

  const parsed = EnvSchema.safeParse(input);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((issue) => `- ${issue.path.join('.')}: ${issue.message}`);
    throw new ConfigError(`Configuração inválida:\n${lines.join('\n')}`);
  }
  const e = parsed.data;

  const database: DatabaseConfig = e.DATABASE_URL
    ? { driver: 'pg', url: e.DATABASE_URL }
    : {
        driver: 'pglite',
        dir:
          e.PGLITE_DIR === PGLITE_MEMORY
            ? null
            : fromRoot(e.PGLITE_DIR ?? resolve(REPO_ROOT, '.data/dev')),
      };

  return {
    env: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    logLevel: e.LOG_LEVEL ?? (e.NODE_ENV === 'test' ? 'silent' : 'info'),
    database,
    mcpTokenHashes: e.MCP_TOKEN_SHA256 ?? [],
    publicOrigin: e.PUBLIC_ORIGIN,
    allowedHosts: e.ALLOWED_HOSTS ?? DEFAULT_ALLOWED_HOSTS,
    webDist: e.WEB_DIST === undefined ? undefined : fromRoot(e.WEB_DIST),
    commit: e.RAILWAY_GIT_COMMIT_SHA,
    webAuth:
      e.WEB_PASSWORD_HASH === undefined
        ? null
        : {
            passwordHash: parsePhc(e.WEB_PASSWORD_HASH) as PhcHash,
            credentialFp: credentialFingerprint(e.WEB_PASSWORD_HASH),
          },
    trustProxyHops: e.TRUST_PROXY_HOPS ?? 0,
    migrationDatabaseUrl: e.MIGRATION_DATABASE_URL,
    appDbPassword: e.APP_DB_PASSWORD,
    pluggy:
      e.PLUGGY_CLIENT_ID !== undefined &&
      e.PLUGGY_CLIENT_SECRET !== undefined &&
      e.PLUGGY_ITEM_ID !== undefined
        ? {
            clientId: e.PLUGGY_CLIENT_ID,
            clientSecret: e.PLUGGY_CLIENT_SECRET,
            itemId: e.PLUGGY_ITEM_ID,
          }
        : null,
  };
}

function fromRoot(path: string): string {
  return isAbsolute(path) ? path : resolve(REPO_ROOT, path);
}
