import { createHash } from 'node:crypto';

/**
 * Política da sessão web (ADR 0010), em funções puras: 30 dias absolutos, 7 dias sem uso,
 * fingerprint da credencial igual ao atual e sessão não revogada.
 */
export const SESSION_ABSOLUTE_TTL_MS = 30 * 24 * 60 * 60_000;
export const SESSION_IDLE_TTL_MS = 7 * 24 * 60 * 60_000;
/** `last_seen_at` é gravado no máximo a cada 5 min. */
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60_000;

/** Campos da linha de `auth_sessions` que a política lê. */
export interface SessionPolicyRow {
  credentialFp: string;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

/**
 * 16 hex de sha256(hash PHC da senha). Trocar a senha (novo hash, novo salt) muda o valor e
 * invalida todas as sessões existentes.
 */
export function credentialFingerprint(passwordHash: string): string {
  return createHash('sha256').update(passwordHash).digest('hex').slice(0, 16);
}

/** Fim por inatividade, limitado ao teto absoluto (a sessão nunca vale além de `expiresAt`). */
export function idleExpiresAt(row: Pick<SessionPolicyRow, 'lastSeenAt' | 'expiresAt'>): Date {
  return new Date(
    Math.min(row.lastSeenAt.getTime() + SESSION_IDLE_TTL_MS, row.expiresAt.getTime()),
  );
}

/** Sessão utilizável em `now` com a credencial cujo fingerprint é `fp`. */
export function isSessionValid(row: SessionPolicyRow, now: Date, fp: string): boolean {
  const t = now.getTime();
  return (
    row.revokedAt === null &&
    row.credentialFp === fp &&
    t < row.expiresAt.getTime() &&
    t < row.lastSeenAt.getTime() + SESSION_IDLE_TTL_MS
  );
}

/** Hora de regravar `last_seen_at`? */
export function shouldTouch(row: Pick<SessionPolicyRow, 'lastSeenAt'>, now: Date): boolean {
  return now.getTime() - row.lastSeenAt.getTime() >= SESSION_TOUCH_INTERVAL_MS;
}

/** Datas de uma sessão nova criada em `now`. */
export function newSessionTimes(now: Date): { createdAt: Date; lastSeenAt: Date; expiresAt: Date } {
  return {
    createdAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_TTL_MS),
  };
}
