import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { ChannelSchema, IdSchema } from '../primitives.ts';
import {
  CursorSchema,
  InstantSchema,
  OperationRefSchema,
  PageLimitSchema,
  pageOf,
} from './ledger-shared.ts';

/** Linhas tocadas por tabela (do `audit_log`). */
export const TableChangesSchema = z.object({
  table: z.string(),
  inserts: z.int().nonnegative(),
  updates: z.int().nonnegative(),
  deletes: z.int().nonnegative(),
});
export type TableChanges = z.infer<typeof TableChangesSchema>;

export const OperationSchema = z.object({
  id: IdSchema,
  channel: ChannelSchema,
  actor: z.string(),
  action: z.string(),
  createdAt: InstantSchema,
  /** Esta operação é o undo de outra. */
  undoOf: IdSchema.nullable(),
  /** Operação que desfez esta. */
  undoneBy: IdSchema.nullable(),
  changes: z.array(TableChangesSchema),
  /** Candidata a undo (não desfeita, não é undo, alterou algo, só tabelas permitidas). */
  undoable: z.boolean(),
});
export type Operation = z.infer<typeof OperationSchema>;

/** Ordem: mais recente primeiro. */
export const ListOperationsQuerySchema = z.object({
  channel: ChannelSchema.optional(),
  /** Prefixo da ação (ex.: `imports.`). */
  action: z.string().trim().min(1).max(100).optional(),
  /** Inclui operações sem alteração em tabela auditada (ex.: revogar sessões). Padrão: não. */
  includeEmpty: z.stringbool().default(false),
  cursor: CursorSchema.optional(),
  limit: PageLimitSchema,
});
export type ListOperationsQuery = z.input<typeof ListOperationsQuerySchema>;

export const OperationPageSchema = pageOf(OperationSchema);
export type OperationPage = z.infer<typeof OperationPageSchema>;

export const UndoOperationBodySchema = z.object({
  /** Simula: diz o que seria revertido e o que bloqueia, sem gravar. */
  dryRun: z.boolean().default(false),
});
export type UndoOperationBody = z.input<typeof UndoOperationBodySchema>;

/**
 * Resultado do undo (ADR 0014). Fora de dryRun, bloqueio vira 409 `UNDO_CONFLICT` com
 * `details.blockingOperations`; em dryRun vem 200 com `canUndo: false` e a lista preenchida.
 */
export const UndoResultSchema = z.object({
  dryRun: z.boolean(),
  /** Operação alvo. */
  operationId: IdSchema,
  /** Operação criada pelo undo; `null` em dryRun. */
  undoOperationId: IdSchema.nullable(),
  canUndo: z.boolean(),
  /** O que é (ou seria) revertido, por tabela. */
  reverted: z.array(TableChangesSchema),
  /** Operações posteriores, não desfeitas e que não são undo, que tocaram as mesmas linhas. */
  blockingOperations: z.array(OperationRefSchema),
});
export type UndoResult = z.infer<typeof UndoResultSchema>;

export const operationsList = defineEndpoint({
  id: 'operations.list',
  method: 'GET',
  path: '/api/operations',
  query: ListOperationsQuerySchema,
  response: OperationPageSchema,
  auth: 'authenticated',
  summary: 'Histórico de operações (auditoria), com o que cada uma alterou e se pode ser desfeita.',
});

export const operationsUndo = defineEndpoint({
  id: 'operations.undo',
  method: 'POST',
  path: '/api/operations/:id/undo',
  params: z.object({ id: IdSchema }),
  body: UndoOperationBodySchema,
  response: UndoResultSchema,
  auth: 'authenticated',
  summary: 'Desfaz uma operação (importação, edição, pareamento…); dryRun mostra o efeito.',
});
