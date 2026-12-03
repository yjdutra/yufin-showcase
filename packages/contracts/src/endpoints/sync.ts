import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { CivilDateSchema, IdSchema } from '../primitives.ts';
import { ImportWarningSchema } from './imports.ts';
import { InstantSchema } from './ledger-shared.ts';

/**
 * Sincronização automática com o MeuPluggy (Open Finance; Etapa 05, ADR 0017).
 *
 * Roda sozinha às 07:00, 13:00 e 19:00 (America/Sao_Paulo) e uma vez logo depois do boot quando a
 * última passou de 8 h. Só existe com `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET` e `PLUGGY_ITEM_ID`
 * configuradas; sem elas `enabled` é `false` e `sync.run` responde 503 `SYNC_DISABLED`.
 *
 * Sempre aditiva: grava lançamentos novos, adota (sem duplicar) os já importados por CSV/OFX e
 * atualiza os que mudaram; nunca apaga por ausência. Cada execução é uma operação desfazível
 * (`operations.undo`) e um lote em `imports.list` (formato `pluggy`).
 */

/**
 * Contagens de uma sincronização:
 * - `inserted`: lançamentos novos;
 * - `adopted`: linhas já importadas por arquivo que passaram a apontar para o Pluggy (sem duplicar;
 *   mantêm data, descrição, entidade e categoria do arquivo);
 * - `updated`: lançamentos do Pluggy já gravados que mudaram (valor, data ou descrição);
 * - `restored`: voltaram do soft delete feito por undo (ADR 0017);
 * - `unchanged`: já existiam iguais;
 * - `skippedUserDeleted`: o Yuri apagou antes; não voltam;
 * - `warnings`: total de avisos (a lista em `warnings` pode vir cortada).
 */
export const SyncCountsSchema = z.object({
  inserted: z.int().nonnegative(),
  adopted: z.int().nonnegative(),
  updated: z.int().nonnegative(),
  restored: z.int().nonnegative(),
  unchanged: z.int().nonnegative(),
  skippedUserDeleted: z.int().nonnegative(),
  warnings: z.int().nonnegative(),
});
export type SyncCounts = z.infer<typeof SyncCountsSchema>;

/** Resultado de uma execução: `ok` gravou (ou não havia nada novo); `error` não gravou nada. */
export const SyncRunStatusSchema = z.enum(['ok', 'error']);
export type SyncRunStatus = z.infer<typeof SyncRunStatusSchema>;

/** O que disparou a execução: horário fixo, recuperação após o boot ou pedido (web/Claude). */
export const SyncTriggerSchema = z.enum(['schedule', 'boot', 'manual']);
export type SyncTrigger = z.infer<typeof SyncTriggerSchema>;

export const SyncLastRunSchema = z.object({
  startedAt: InstantSchema,
  finishedAt: InstantSchema,
  status: SyncRunStatusSchema,
  trigger: SyncTriggerSchema,
  /**
   * Só com `status: 'error'`: código estável (`SyncErrorCode`), nunca texto cru do Pluggy.
   * `PLUGGY_CONSENT_REQUIRED` = o Yuri precisa renovar a autorização em meu.pluggy.ai.
   */
  errorCode: z.string().nullable(),
  /** Zeros quando `status: 'error'` (nada gravado). */
  counts: SyncCountsSchema,
  /** Operação para `operations.undo`; `null` em erro ou quando nada mudou. */
  operationId: IdSchema.nullable(),
});
export type SyncLastRun = z.infer<typeof SyncLastRunSchema>;

export const SyncStatusSchema = z.object({
  /** Credenciais do Pluggy configuradas no servidor. */
  enabled: z.boolean(),
  /** Há uma sincronização em andamento agora. */
  running: z.boolean(),
  /** Última execução (com sucesso ou não); `null` se nunca rodou. */
  lastRun: SyncLastRunSchema.nullable(),
  /** Fim da última execução com sucesso ("Atualizado automaticamente às hh:mm"); `null` se nunca. */
  lastSuccessAt: InstantSchema.nullable(),
  /** Próxima execução agendada; `null` quando desligada. */
  nextRunAt: InstantSchema.nullable(),
  /** Validade do consentimento Open Finance do item, quando o Pluggy informa. */
  consentExpiresAt: InstantSchema.nullable(),
  /**
   * Status do item no Pluggy na última consulta (ex.: `UPDATED`, `UPDATING`, `LOGIN_ERROR`,
   * `OUTDATED`, `WAITING_USER_INPUT`); `null` se nunca consultado.
   */
  itemStatus: z.string().nullable(),
  /** Data civil do lançamento mais recente vindo do Pluggy (não apagado), ou `null`. */
  lastTransactionDate: CivilDateSchema.nullable(),
});
export type SyncStatus = z.infer<typeof SyncStatusSchema>;

export const RunSyncBodySchema = z.object({
  /** Simula: busca no Pluggy e devolve as contagens sem gravar nada (`operationId` nulo). */
  dryRun: z.boolean().default(false),
});
export type RunSyncBody = z.input<typeof RunSyncBodySchema>;

/** Teto de avisos detalhados na resposta (`counts.warnings` traz o total). */
export const SYNC_MAX_WARNINGS = 50;

export const SyncRunResultSchema = z.object({
  dryRun: z.boolean(),
  startedAt: InstantSchema,
  finishedAt: InstantSchema,
  /** Janela consultada no Pluggy (datas civis, inclusive). */
  window: z.object({ from: CivilDateSchema, to: CivilDateSchema }),
  counts: SyncCountsSchema,
  /** Avisos (ex.: descrição sem regra conhecida). `message` pode citar texto do extrato. */
  warnings: z.array(ImportWarningSchema).max(SYNC_MAX_WARNINGS),
  /** Lote gravado (`imports.list`); `null` em dryRun ou sem mudanças. */
  batchId: IdSchema.nullable(),
  /** Operação para `operations.undo`; `null` em dryRun ou sem mudanças. */
  operationId: IdSchema.nullable(),
});
export type SyncRunResult = z.infer<typeof SyncRunResultSchema>;

export const syncStatus = defineEndpoint({
  id: 'sync.status',
  method: 'GET',
  path: '/api/sync/status',
  response: SyncStatusSchema,
  auth: 'authenticated',
  summary: 'Estado da sincronização automática com o MeuPluggy (última execução, próxima, erro).',
});

export const syncRun = defineEndpoint({
  id: 'sync.run',
  method: 'POST',
  path: '/api/sync/run',
  body: RunSyncBodySchema,
  response: SyncRunResultSchema,
  auth: 'authenticated',
  summary: 'Sincroniza agora com o MeuPluggy (aditivo, desfazível); dryRun simula.',
});
