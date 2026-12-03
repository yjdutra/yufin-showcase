import { ApiError, AuthErrorCode } from '@yufin/contracts';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { hashSessionToken, isSessionTokenFormat } from '../auth/cookie.ts';
import {
  hasRequestBody,
  isJsonContentType,
  isMutatingMethod,
  isOriginAllowed,
} from '../auth/csrf.ts';
import type { AuthRuntime } from '../auth/runtime.ts';
import { isSessionValid, shouldTouch } from '../auth/session-policy.ts';
import { findActiveSession, touchSession } from '../auth/sessions.ts';
import type { Caller } from '../caller.ts';
import type { AuthSessionRow } from '../db/schema/index.ts';
import { ErrorCode } from './error-handler.ts';
import { readInternalCaller } from './internal-caller.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** Quem está chamando; `null` = anônimo. Definido pelo auth-gate em `onRequest`. */
    caller: Caller | null;
    /** Sessão web válida da requisição (só quando o caller veio do cookie). */
    session: AuthSessionRow | null;
  }
  interface FastifyContextConfig {
    /**
     * `public`: allowlist do `/api`. `authenticated` (ou ausente): exige caller. `mcp`: a rota
     * `/mcp` faz a própria autenticação (Bearer).
     */
    auth?: 'public' | 'authenticated' | 'mcp';
    endpointId?: string;
  }
}

/** Requisição feita por `app.inject` (light-my-request), nunca pela rede. */
function isInjected(req: FastifyRequest): boolean {
  return '_lightMyRequest' in req.raw;
}

/**
 * Sessão web (cookie → formato → sha256 → linha não revogada → `isSessionValid`). Atualiza
 * `last_seen_at` no máximo a cada 5 min. Sem credenciais web configuradas, nenhuma sessão vale.
 */
async function sessionCaller(req: FastifyRequest, rt: AuthRuntime): Promise<Caller | null> {
  const webAuth = rt.config.webAuth;
  if (webAuth === null) return null;
  const token = req.cookies[rt.cookie.name];
  if (token === undefined || !isSessionTokenFormat(token)) return null;

  const row = await findActiveSession(rt.db.db, hashSessionToken(token));
  if (row === null) return null;
  const now = rt.clock();
  if (!isSessionValid(row, now, webAuth.credentialFp)) return null;
  if (shouldTouch(row, now)) {
    await touchSession(rt.db.db, row.id, now);
    row.lastSeenAt = now;
  }
  req.session = row;
  return { channel: 'web', actor: `web#${row.id}` };
}

/**
 * Deny-by-default (ADR 0008) + CSRF (ADR 0010), só em rotas cujo **padrão registrado** começa com
 * `/api` (decide pelo padrão, não pela URL crua, para que variações de encoding não escapem):
 *
 * 1. Mutação vinda da rede: `Origin` obrigatório e igual a `PUBLIC_ORIGIN` (dev: host do `Origin`
 *    = `Host`) → senão 403 `ORIGIN_REJECTED`. Chamadas via inject (MCP, testes) são isentas.
 * 2. Mutação com corpo: só `application/json` → senão 415 (vale também para inject).
 * 3. Caller: interno (inject do MCP) ou sessão web (cookie). Rota não `public` sem caller → 401.
 *
 * 404 segue para o not-found handler.
 */
export function registerAuthGate(app: FastifyInstance, rt: AuthRuntime): void {
  app.decorateRequest('caller', null);
  app.decorateRequest('session', null);

  app.addHook('onRequest', async (req) => {
    if (req.is404) return;
    const pattern = req.routeOptions.url;
    if (pattern === undefined || !isApiPattern(pattern)) return;

    if (isMutatingMethod(req.method)) {
      if (
        !isInjected(req) &&
        !isOriginAllowed(req.headers.origin, req.headers.host, rt.config.publicOrigin)
      ) {
        throw new ApiError(403, AuthErrorCode.ORIGIN_REJECTED, 'Origem da requisição recusada.');
      }
      if (hasRequestBody(req.headers) && !isJsonContentType(req.headers['content-type'])) {
        throw new ApiError(
          415,
          ErrorCode.UNSUPPORTED_MEDIA_TYPE,
          'O corpo precisa ser application/json.',
        );
      }
    }

    req.caller = readInternalCaller(req) ?? (await sessionCaller(req, rt));

    if (req.routeOptions.config.auth === 'public') return;
    if (req.caller === null) {
      throw new ApiError(401, AuthErrorCode.UNAUTHENTICATED, 'Autenticação necessária.');
    }
  });
}

function isApiPattern(pattern: string): boolean {
  return pattern === '/api' || pattern.startsWith('/api/');
}
