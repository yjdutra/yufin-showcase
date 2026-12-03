import type { Config } from '../config.ts';
import type { DbHandle } from '../db/client.ts';
import { type SessionCookiePolicy, sessionCookiePolicy } from './cookie.ts';
import { Semaphore } from './semaphore.ts';
import { LoginThrottle } from './throttle.ts';

/** argon2 simultâneos e fila (ADR 0010): 2 rodando, 4 esperando; o resto recebe 429. */
export const ARGON2_CONCURRENCY = 2;
export const ARGON2_QUEUE = 4;

/**
 * Estado da autenticação web de uma instância da app: config, banco, relógio, política do cookie,
 * throttle e semáforo do argon2 (em memória; um por `buildApp`).
 */
export interface AuthRuntime {
  config: Pick<Config, 'webAuth' | 'publicOrigin'>;
  db: DbHandle;
  clock: () => Date;
  cookie: SessionCookiePolicy;
  throttle: LoginThrottle;
  argon2: Semaphore;
}

export function createAuthRuntime(deps: {
  config: Pick<Config, 'webAuth' | 'publicOrigin'>;
  db: DbHandle;
  clock: () => Date;
}): AuthRuntime {
  return {
    ...deps,
    cookie: sessionCookiePolicy(deps.config.publicOrigin),
    throttle: new LoginThrottle(deps.clock),
    argon2: new Semaphore(ARGON2_CONCURRENCY, ARGON2_QUEUE),
  };
}
