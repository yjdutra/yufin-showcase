import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { IdSchema } from '../primitives.ts';

const InstantSchema = z.iso.datetime({ offset: true });

/** Sessão web atual. `expiresAt` é o teto absoluto; `idleExpiresAt`, o fim por inatividade. */
export const SessionInfoSchema = z.object({
  id: IdSchema,
  createdAt: InstantSchema,
  expiresAt: InstantSchema,
  idleExpiresAt: InstantSchema,
});
export type SessionInfo = z.infer<typeof SessionInfoSchema>;

/** Só a senha (login web de fator único; ADR 0010, revisão 2026-09-30). */
export const LoginBodySchema = z.object({
  password: z.string().min(1).max(256),
});
export type LoginBody = z.infer<typeof LoginBodySchema>;

export const SessionStateSchema = z.discriminatedUnion('authenticated', [
  z.object({ authenticated: z.literal(false) }),
  z.object({ authenticated: z.literal(true), session: SessionInfoSchema }),
]);
export type SessionState = z.infer<typeof SessionStateSchema>;

/** `others` mantém a sessão do caller; só faz sentido no canal web. */
export const RevokeSessionsBodySchema = z.object({
  scope: z.enum(['all', 'others']),
});
export type RevokeSessionsBody = z.infer<typeof RevokeSessionsBodySchema>;

export const RevokeSessionsResultSchema = z.object({
  revoked: z.int().nonnegative(),
});
export type RevokeSessionsResult = z.infer<typeof RevokeSessionsResultSchema>;

export const authLogin = defineEndpoint({
  id: 'auth.login',
  method: 'POST',
  path: '/api/auth/login',
  body: LoginBodySchema,
  response: SessionInfoSchema,
  auth: 'public',
  summary: 'Entra com a senha e abre a sessão web (cookie).',
});

export const authLogout = defineEndpoint({
  id: 'auth.logout',
  method: 'POST',
  path: '/api/auth/logout',
  response: z.undefined(),
  successStatus: 204,
  auth: 'authenticated',
  summary: 'Encerra a sessão web atual (idempotente).',
});

export const authSession = defineEndpoint({
  id: 'auth.session',
  method: 'GET',
  path: '/api/auth/session',
  response: SessionStateSchema,
  auth: 'public',
  summary: 'Estado da sessão web do caller (sempre 200).',
});

export const authRevokeSessions = defineEndpoint({
  id: 'auth.revokeSessions',
  method: 'POST',
  path: '/api/auth/sessions/revoke',
  body: RevokeSessionsBodySchema,
  response: RevokeSessionsResultSchema,
  auth: 'authenticated',
  summary: 'Revoga todas as sessões web ou todas menos a atual.',
});
