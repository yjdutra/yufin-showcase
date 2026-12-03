import type { Channel, SessionInfo } from '@yufin/contracts';
import { and, eq, gt, isNull, ne } from 'drizzle-orm';
import type { Db, Tx } from '../db/client.ts';
import { newId } from '../db/ids.ts';
import {
  type AuthSessionRow,
  authSessions,
  SESSION_USER_AGENT_MAX,
  type SessionRevokeReason,
} from '../db/schema/index.ts';
import { idleExpiresAt, newSessionTimes } from './session-policy.ts';

/**
 * Acesso a `auth_sessions`. Fora de `withOperation` de propósito (tabela sem trigger de auditoria,
 * ADR 0010), exceto a revogação em massa, que a rota envolve numa operação. Nenhuma query recebe
 * token ou senha: só o sha256 do token (o `DrizzleQueryError` loga os parâmetros).
 */

export interface NewSession {
  tokenHash: string;
  credentialFp: string;
  now: Date;
  userAgent: string | undefined;
  ip: string;
}

/** Cria a sessão web (o token só chega aqui como sha256). */
export async function createSession(db: Db, input: NewSession): Promise<AuthSessionRow> {
  const [row] = await db
    .insert(authSessions)
    .values({
      id: newId(),
      tokenHash: input.tokenHash,
      credentialFp: input.credentialFp,
      ...newSessionTimes(input.now),
      userAgent: input.userAgent?.slice(0, SESSION_USER_AGENT_MAX) ?? null,
      ip: input.ip,
    })
    .returning();
  return row as AuthSessionRow;
}

/** Sessão não revogada pelo hash do token (a política completa é `isSessionValid`). */
export async function findActiveSession(db: Db, tokenHash: string): Promise<AuthSessionRow | null> {
  const [row] = await db
    .select()
    .from(authSessions)
    .where(and(eq(authSessions.tokenHash, tokenHash), isNull(authSessions.revokedAt)))
    .limit(1);
  return row ?? null;
}

/** Regrava `last_seen_at` (chamado no máximo a cada 5 min por sessão). */
export async function touchSession(db: Db, id: string, now: Date): Promise<void> {
  await db
    .update(authSessions)
    .set({ lastSeenAt: now })
    .where(and(eq(authSessions.id, id), isNull(authSessions.revokedAt)));
}

export interface RevokeInput {
  reason: SessionRevokeReason;
  by: Channel;
  now: Date;
}

/** Revoga uma sessão (logout). Idempotente: sessão já revogada não muda. */
export async function revokeSession(db: Db | Tx, id: string, input: RevokeInput): Promise<boolean> {
  const rows = await db
    .update(authSessions)
    .set({ revokedAt: input.now, revokedReason: input.reason, revokedBy: input.by })
    .where(and(eq(authSessions.id, id), isNull(authSessions.revokedAt)))
    .returning({ id: authSessions.id });
  return rows.length > 0;
}

/**
 * Revoga todas as sessões ainda não revogadas e não expiradas pelo teto absoluto, exceto
 * `exceptId` (escopo `others`). Devolve quantas revogou.
 */
export async function revokeSessions(
  db: Db | Tx,
  input: RevokeInput & { exceptId?: string },
): Promise<number> {
  const conditions = [isNull(authSessions.revokedAt), gt(authSessions.expiresAt, input.now)];
  if (input.exceptId !== undefined) conditions.push(ne(authSessions.id, input.exceptId));
  const rows = await db
    .update(authSessions)
    .set({ revokedAt: input.now, revokedReason: input.reason, revokedBy: input.by })
    .where(and(...conditions))
    .returning({ id: authSessions.id });
  return rows.length;
}

/** Linha → `SessionInfo` do contrato. */
export function toSessionInfo(row: AuthSessionRow): SessionInfo {
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    idleExpiresAt: idleExpiresAt(row).toISOString(),
  };
}
