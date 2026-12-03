import { ApiError, AuthErrorCode, endpoints, type TooManyAttemptsDetails } from '@yufin/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { generateSessionToken, hashSessionToken } from '../auth/cookie.ts';
import { verifyPassword } from '../auth/password.ts';
import type { AuthRuntime } from '../auth/runtime.ts';
import { SemaphoreFullError } from '../auth/semaphore.ts';
import { createSession, revokeSession, revokeSessions, toSessionInfo } from '../auth/sessions.ts';
import { withOperation } from '../db/with-operation.ts';
import { ErrorCode } from '../http/error-handler.ts';
import { readInternalCaller } from '../http/internal-caller.ts';
import { registerEndpoint as route } from '../http/register-endpoint.ts';

/** Rate limit por IP (ADR 0010): login 10/min; demais rotas de `/api/auth/*` 30/min. */
export const LOGIN_RATE_LIMIT = { max: 10, timeWindow: 60_000 } as const;
export const AUTH_RATE_LIMIT = { max: 30, timeWindow: 60_000 } as const;

const INVALID_CREDENTIALS_MESSAGE = 'Senha incorreta.';

export function tooManyAttempts(retryAfterSeconds: number): ApiError {
  const details: TooManyAttemptsDetails = { retryAfterSeconds };
  return new ApiError(
    429,
    AuthErrorCode.TOO_MANY_ATTEMPTS,
    'Muitas tentativas. Tente de novo mais tarde.',
    details,
  );
}

/**
 * Rotas da sessão web (ADR 0010): login, logout, estado da sessão e revogação. Os logs levam só
 * `ip`, motivo e id da sessão: nunca senha, token ou cookie.
 */
export function registerAuthRoutes(app: FastifyInstance, rt: AuthRuntime): void {
  if (rt.config.webAuth === null) {
    app.log.warn('WEB_PASSWORD_HASH não definida: /api/auth/login responderá 503');
  }
  registerLogin(app, rt);
  registerLogout(app, rt);
  registerSession(app, rt);
  registerRevoke(app, rt);
}

function registerLogin(app: FastifyInstance, rt: AuthRuntime): void {
  route(
    app,
    endpoints.authLogin,
    async ({ body }, { req, reply }) => {
      // O MCP não faz login (ADR 0010): só requisições do navegador abrem sessão.
      if (readInternalCaller(req) !== null) {
        throw new ApiError(400, ErrorCode.BAD_REQUEST, 'Login só pelo navegador.');
      }
      const ip = req.ip;
      const state = rt.throttle.check(ip);
      if (state.blocked) {
        req.log.warn({ ip }, 'login bloqueado pelo throttle');
        throw tooManyAttempts(state.retryAfterSeconds);
      }
      const webAuth = rt.config.webAuth;
      if (webAuth === null) {
        throw new ApiError(
          503,
          AuthErrorCode.AUTH_NOT_CONFIGURED,
          'Login web não configurado no servidor.',
        );
      }

      let passwordOk: boolean;
      try {
        passwordOk = await rt.argon2.run(() => verifyPassword(body.password, webAuth.passwordHash));
      } catch (err) {
        if (err instanceof SemaphoreFullError) {
          req.log.warn({ ip }, 'login recusado: fila do argon2 cheia');
          throw tooManyAttempts(1);
        }
        throw err;
      }
      if (!passwordOk) {
        rt.throttle.fail(ip);
        req.log.warn({ ip, reason: 'password' }, 'login recusado');
        throw new ApiError(401, AuthErrorCode.INVALID_CREDENTIALS, INVALID_CREDENTIALS_MESSAGE);
      }

      // O relógio é lido depois do argon2 (a fila pode ter esperado).
      const token = generateSessionToken();
      const row = await createSession(rt.db.db, {
        tokenHash: hashSessionToken(token),
        credentialFp: webAuth.credentialFp,
        now: rt.clock(),
        userAgent: req.headers['user-agent'],
        ip,
      });
      rt.throttle.succeed(ip);
      reply.setCookie(rt.cookie.name, token, rt.cookie.options);
      req.log.info({ ip, sessionId: row.id }, 'login ok');
      return toSessionInfo(row);
    },
    { config: { rateLimit: LOGIN_RATE_LIMIT } },
  );
}

function registerLogout(app: FastifyInstance, rt: AuthRuntime): void {
  route(
    app,
    endpoints.authLogout,
    async (_input, { caller, req, reply }) => {
      if (caller?.channel !== 'web' || req.session === null) {
        throw new ApiError(400, ErrorCode.BAD_REQUEST, 'Logout só vale para a sessão web.');
      }
      // Sem withOperation: auth_sessions não é auditada e logout não é ação de negócio (ADR 0010).
      await revokeSession(rt.db.db, req.session.id, {
        reason: 'logout',
        by: 'web',
        now: rt.clock(),
      });
      clearSessionCookie(reply, rt);
      req.log.info({ sessionId: req.session.id }, 'logout');
      return undefined;
    },
    { config: { rateLimit: AUTH_RATE_LIMIT } },
  );
}

function registerSession(app: FastifyInstance, rt: AuthRuntime): void {
  route(
    app,
    endpoints.authSession,
    async (_input, { req, reply }) => {
      if (req.session !== null) {
        return { authenticated: true as const, session: toSessionInfo(req.session) };
      }
      // Cookie presente mas sem sessão válida (expirada, revogada, credencial trocada): apaga.
      if (hasSessionCookie(req, rt)) clearSessionCookie(reply, rt);
      return { authenticated: false as const };
    },
    { config: { rateLimit: AUTH_RATE_LIMIT } },
  );
}

function registerRevoke(app: FastifyInstance, rt: AuthRuntime): void {
  route(
    app,
    endpoints.authRevokeSessions,
    async ({ body }, { caller, req, reply }) => {
      if (caller === null) {
        throw new ApiError(401, AuthErrorCode.UNAUTHENTICATED, 'Autenticação necessária.');
      }
      const current = caller.channel === 'web' ? req.session : null;
      if (body.scope === 'others' && current === null) {
        throw new ApiError(
          400,
          ErrorCode.BAD_REQUEST,
          'O escopo "others" só vale para a sessão web (use "all").',
        );
      }
      // Em withOperation (decisão do orquestrador): a revogação fica em `operations` com o canal do
      // caller, embora auth_sessions não tenha trigger (nada vai ao audit_log).
      const { result: revoked } = await withOperation(
        rt.db.db,
        caller,
        { action: 'auth.sessions.revoke', requestId: req.id },
        (tx) =>
          revokeSessions(tx, {
            reason: body.scope === 'all' ? 'revoke_all' : 'revoke_others',
            by: caller.channel,
            now: rt.clock(),
            ...(body.scope === 'others' && current !== null ? { exceptId: current.id } : {}),
          }),
      );
      if (body.scope === 'all' && current !== null) clearSessionCookie(reply, rt);
      req.log.info(
        { scope: body.scope, revoked, channel: caller.channel },
        'sessões web revogadas',
      );
      return { revoked };
    },
    { config: { rateLimit: AUTH_RATE_LIMIT } },
  );
}

function hasSessionCookie(req: FastifyRequest, rt: AuthRuntime): boolean {
  return req.cookies[rt.cookie.name] !== undefined;
}

function clearSessionCookie(reply: FastifyReply, rt: AuthRuntime): void {
  const { maxAge: _maxAge, ...options } = rt.cookie.options;
  reply.clearCookie(rt.cookie.name, options);
}
