import { createHash, randomBytes } from 'node:crypto';
import type { CookieSerializeOptions } from '@fastify/cookie';
import { SESSION_ABSOLUTE_TTL_MS } from './session-policy.ts';

/**
 * Cookie da sessão web (ADR 0010). Com origem pública https: `__Host-yufin_session` (`Secure`,
 * `Path=/`, sem `Domain`). Sem https (dev na LAN): `yufin_session` sem `Secure`. Sempre `HttpOnly`
 * e `SameSite=Strict`. O token tem 32 bytes aleatórios em base64url; o banco guarda só o sha256.
 */
export const SECURE_COOKIE_NAME = '__Host-yufin_session';
export const DEV_COOKIE_NAME = 'yufin_session';

const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export interface SessionCookiePolicy {
  name: string;
  options: CookieSerializeOptions;
}

/** Política do cookie: `secure` quando a origem pública é https (sempre, em produção). */
export function sessionCookiePolicy(publicOrigin: string | undefined): SessionCookiePolicy {
  const secure = publicOrigin?.startsWith('https://') === true;
  return {
    name: secure ? SECURE_COOKIE_NAME : DEV_COOKIE_NAME,
    options: {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure,
      maxAge: Math.floor(SESSION_ABSOLUTE_TTL_MS / 1000),
    },
  };
}

export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Token com o formato emitido (barra lixo antes de tocar o banco). */
export function isSessionTokenFormat(value: string): boolean {
  return TOKEN_FORMAT.test(value);
}

/** sha256 hex do token: a única forma em que ele entra no banco (e, portanto, em logs de SQL). */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
