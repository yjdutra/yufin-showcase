import { sql } from 'drizzle-orm';
import { check, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const SESSION_REVOKE_REASONS = ['logout', 'revoke_all', 'revoke_others'] as const;
export type SessionRevokeReason = (typeof SESSION_REVOKE_REASONS)[number];

/** Comprimento máximo de `user_agent` gravado (truncado na app). */
export const SESSION_USER_AGENT_MAX = 200;

/**
 * Sessões web (ADR 0010). **Fora da auditoria por trigger** (exceção registrada no ADR 0010): a
 * própria linha é o registro (criação, revogação, motivo, canal, ip, user agent). O token só
 * existe como sha256 (`token_hash`).
 */
export const authSessions = pgTable(
  'auth_sessions',
  {
    id: uuid('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    credentialFp: text('credential_fp').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason', { enum: SESSION_REVOKE_REASONS }),
    revokedBy: text('revoked_by'),
    userAgent: text('user_agent'),
    ip: text('ip'),
  },
  (t) => [
    check(
      'auth_sessions_revoked_reason_check',
      sql`${t.revokedReason} in ('logout', 'revoke_all', 'revoke_others')`,
    ),
    check(
      'auth_sessions_revoked_consistency_check',
      sql`(${t.revokedAt} is null) = (${t.revokedReason} is null)`,
    ),
    check('auth_sessions_user_agent_len_check', sql`char_length(${t.userAgent}) <= 200`),
  ],
);

export type AuthSessionRow = typeof authSessions.$inferSelect;
