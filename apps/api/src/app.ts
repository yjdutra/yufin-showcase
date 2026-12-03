import { randomUUID } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifySwagger from '@fastify/swagger';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';
import { createAuthRuntime } from './auth/runtime.ts';
import type { Config } from './config.ts';
import type { DbHandle } from './db/client.ts';
import { registerAuthGate } from './http/auth-gate.ts';
import { registerErrorHandlers } from './http/error-handler.ts';
import { registerSpa } from './http/spa.ts';
import { loggerOptions } from './logger.ts';
import { registerMcp } from './mcp-wiring.ts';
import { registerAuthRoutes, tooManyAttempts } from './routes/auth.ts';
import { registerCategoryRoutes } from './routes/categories.ts';
import { registerLedgerRoutes } from './routes/ledger.ts';
import { registerPlanRoutes } from './routes/plan.ts';
import { registerSyncRoutes } from './routes/sync.ts';
import { registerSystemRoutes } from './routes/system.ts';
import { createSyncRuntime, type SyncRuntime } from './services/sync-runtime.ts';

/** Limite de corpo do `/api` (o handler do `/mcp` define o seu, 4 MiB). */
export const API_BODY_LIMIT = 1024 * 1024;

export interface AppDeps {
  config: Config;
  db: DbHandle;
  /** Relógio injetável (testes). Padrão: `new Date()`. */
  clock?: () => Date;
  /**
   * Sincronização com o MeuPluggy (ADR 0017). Padrão: criada da config (`PLUGGY_*`; ausentes =
   * desligada). Testes injetam uma com client falso e relógio próprio.
   */
  sync?: SyncRuntime;
  /** Liga o agendador da sincronização (só o `main.ts`; testes não). Padrão: `false`. */
  syncScheduler?: boolean;
  /**
   * Registros extras, feitos depois das rotas do núcleo e antes do `ready` (ex.: rotas de teste).
   * Recebem a instância raiz, então podem usar `createInternalApiClient(app, …)`.
   */
  extensions?: ReadonlyArray<(app: FastifyInstance, deps: ResolvedAppDeps) => Promise<void> | void>;
}

export type ResolvedAppDeps = Required<Omit<AppDeps, 'extensions'>>;

/**
 * Monta a aplicação (sem `listen`): `/api` (contratos Zod, deny-by-default), SPA e `/mcp`.
 * Quem chama é dono do `db` (fecha depois de `app.close()`).
 */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config } = deps;
  const clock = deps.clock ?? (() => new Date());

  const app = Fastify({
    logger: loggerOptions(config),
    bodyLimit: API_BODY_LIMIT,
    genReqId: () => randomUUID(),
    trustProxy: trustProxyFor(config.trustProxyHops),
  });

  const resolved: ResolvedAppDeps = {
    config,
    db: deps.db,
    clock,
    sync:
      deps.sync ??
      createSyncRuntime({ db: deps.db.db, pluggy: config.pluggy, clock, log: app.log }),
    syncScheduler: deps.syncScheduler ?? false,
  };

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // OpenAPI gerado dos schemas Zod dos contratos (`app.swagger()`); sem rota pública por ora.
  await app.register(fastifySwagger, {
    openapi: { info: { title: 'YuFin API', version: '0.0.0' } },
    transform: jsonSchemaTransform,
  });

  const auth = createAuthRuntime(resolved);
  await app.register(fastifyCookie);
  await registerSecurityHeaders(app, config);
  // Rate limit só nas rotas que declaram `config.rateLimit` (auth); erro no formato único.
  await app.register(fastifyRateLimit, {
    global: false,
    errorResponseBuilder: (_req, context) =>
      tooManyAttempts(Math.max(1, Math.ceil(context.ttl / 1000))),
  });

  registerAuthGate(app, auth);
  const notFoundFallback = await registerSpa(app, config.webDist);
  registerErrorHandlers(app, { notFoundFallback });

  registerSystemRoutes(app, resolved);
  registerAuthRoutes(app, auth);
  registerLedgerRoutes(app, resolved);
  registerCategoryRoutes(app, resolved);
  registerPlanRoutes(app, resolved);
  registerSyncRoutes(app, resolved);

  // Agendador da sincronização: para no `close` (antes de fechar o banco, que é do chamador).
  app.addHook('onClose', async () => resolved.sync.stop());

  // `/mcp` (Streamable HTTP, stateless): tools chamam o próprio `/api` via caller interno `mcp`.
  await registerMcp(app, config);

  for (const extend of deps.extensions ?? []) {
    await extend(app, resolved);
  }

  if (resolved.syncScheduler) await resolved.sync.startScheduler();

  return app;
}

/**
 * Cabeçalhos de segurança (ADR 0010, etapa 02 A.2): CSP estrita só com a própria origem (o build da
 * web não tem script nem style inline), HSTS e `upgrade-insecure-requests` só em produção (dev é
 * http na LAN), `Referrer-Policy: no-referrer`, COOP/CORP `same-origin`. Respostas do `/api` levam
 * `Cache-Control: no-store` (sessão e dados financeiros nunca em cache).
 */
async function registerSecurityHeaders(app: FastifyInstance, config: Config): Promise<void> {
  const production = config.env === 'production';
  await app.register(fastifyHelmet, {
    global: true,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        manifestSrc: ["'self'"],
        workerSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(production ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    hsts: production ? { maxAge: 31_536_000, includeSubDomains: true, preload: false } : false,
    referrerPolicy: { policy: 'no-referrer' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });

  app.addHook('onSend', async (req, reply, payload) => {
    if (isApiPath(req.routeOptions.url) || isApiPath(req.url)) {
      reply.header('cache-control', 'no-store');
    }
    return payload;
  });
}

function isApiPath(path: string | undefined): boolean {
  if (path === undefined) return false;
  return path === '/api' || path.startsWith('/api/') || path.startsWith('/api?');
}

/**
 * `trustProxy` por contagem de saltos (ADR 0011). `req.ip` passa a ser o endereço `hops` saltos
 * antes do socket no X-Forwarded-For (Railway: 1, o edge acrescenta o IP real ao fim). 0 = ignora
 * XFF. **Não** usar `trustProxy: <número>`: a Fastify 5.12 trata número como "não confiar em nada"
 * (fail-closed), e todo cliente viraria o IP do edge, dividindo um único balde de rate limit.
 */
export function trustProxyFor(hops: number): false | ((address: string, hop: number) => boolean) {
  if (hops <= 0) return false;
  return (_address, hop) => hop < hops;
}
