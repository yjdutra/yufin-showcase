import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { ChannelSchema, CivilDateSchema } from '../primitives.ts';

export const HealthSchema = z.object({ status: z.literal('ok') });
export type Health = z.infer<typeof HealthSchema>;

export const StatusSchema = z.object({
  app: z.object({
    name: z.string(),
    version: z.string(),
    commit: z.string().optional(),
    env: z.string(),
  }),
  db: z.object({
    driver: z.enum(['pg', 'pglite']),
    migrationsApplied: z.int().nonnegative(),
    lastMigration: z.string().nullable(),
  }),
  time: z.object({
    now: z.iso.datetime({ offset: true }),
    today: CivilDateSchema,
    timeZone: z.string(),
  }),
  caller: z.object({
    channel: ChannelSchema,
  }),
  /**
   * Endereço do dashboard web (a origem pública do app, `PUBLIC_ORIGIN`). `null` quando não
   * configurado, como no dev local. As skills usam este campo para o link "Veja em …", em vez de
   * fixar o domínio no repositório.
   */
  dashboardUrl: z.url().nullable(),
});
export type Status = z.infer<typeof StatusSchema>;

export const health = defineEndpoint({
  id: 'system.health',
  method: 'GET',
  path: '/api/health',
  response: HealthSchema,
  auth: 'public',
  summary: 'Verificação de vida do processo.',
});

export const status = defineEndpoint({
  id: 'system.status',
  method: 'GET',
  path: '/api/status',
  response: StatusSchema,
  auth: 'authenticated',
  summary: 'Versão, estado do banco, relógio e canal do caller.',
});
