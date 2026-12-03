import {
  ChannelSchema,
  endpoints,
  IdSchema,
  type ListOperationsQuery,
  OperationRefSchema,
  OperationSchema,
  type TableChanges,
  TableChangesSchema,
  type UndoResult,
} from '@yufin/contracts';
import { z } from 'zod';
import { defineTool, type ToolContext, ToolInputError } from '../define-tool.ts';
import { sanitizeUntrustedText } from '../untrusted-text.ts';
import { CursorInput, IdInput, LimitInput } from './ledger-shared.ts';

const ACTOR_MAX_CHARS = 80;

const UndoOutSchema = z.object({
  dryRun: z.boolean(),
  executed: z.boolean().describe('true só quando o undo foi gravado nesta chamada.'),
  operationId: IdSchema.describe('Operação alvo.'),
  undoOperationId: IdSchema.nullable().describe(
    'Operação criada pelo undo (não pode ser desfeita); null se não executou.',
  ),
  canUndo: z.boolean(),
  affectedRows: z
    .int()
    .nonnegative()
    .describe('Linhas revertidas (ou a reverter). Use como expectedCount ao executar.'),
  reverted: z.array(TableChangesSchema).describe('Revertido (ou a reverter), por tabela.'),
  blockingOperations: z
    .array(OperationRefSchema)
    .describe('Operações posteriores que impedem o undo; desfaça-as antes, da mais recente.'),
});

function countRows(changes: TableChanges[]): number {
  return changes.reduce((n, c) => n + c.inserts + c.updates + c.deletes, 0);
}

function undoOut(res: UndoResult, executed: boolean): z.infer<typeof UndoOutSchema> {
  return {
    dryRun: res.dryRun,
    executed,
    operationId: res.operationId,
    undoOperationId: res.undoOperationId,
    canUndo: res.canUndo,
    affectedRows: countRows(res.reverted),
    reverted: res.reverted,
    blockingOperations: res.blockingOperations,
  };
}

export function registerOperationTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'list_operations',
    {
      title: 'Histórico de operações',
      description:
        'Use para achar o operationId de algo a desfazer ou auditar o que mudou (mais recente ' +
        'primeiro): canal (web, mcp…), ação, data, linhas tocadas por tabela, se já foi desfeita ' +
        'e se pode ser desfeita. Filtre por action com prefixo (ex.: "imports."). Paginação por ' +
        'cursor. Não altera nada.',
      inputSchema: z.object({
        channel: ChannelSchema.optional().describe('Só operações deste canal.'),
        action: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .optional()
          .describe('Prefixo da ação (ex.: "imports.", "transactions.", "transfers.").'),
        includeEmpty: z
          .boolean()
          .default(false)
          .describe('true inclui operações que não alteraram tabela auditada.'),
        cursor: CursorInput,
        limit: LimitInput(20),
      }),
      outputSchema: z.object({
        items: z.array(OperationSchema),
        nextCursor: z.string().nullable().describe('Passe em cursor para a próxima página.'),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args, api) => {
      const query: ListOperationsQuery = {
        limit: args.limit,
        includeEmpty: String(args.includeEmpty),
      };
      if (args.channel) query.channel = args.channel;
      if (args.action) query.action = args.action;
      if (args.cursor) query.cursor = args.cursor;
      const res = await api.call(endpoints.operationsList, { query });
      return {
        items: res.items.map((op) => ({
          ...op,
          actor: sanitizeUntrustedText(op.actor, ACTOR_MAX_CHARS),
        })),
        nextCursor: res.nextCursor,
      };
    },
  );

  defineTool(
    ctx,
    'undo_operation',
    {
      title: 'Desfazer operação',
      description:
        'Use quando o Yuri pedir para desfazer algo (uma importação, edição, pareamento, ' +
        'exclusão). Primeiro chame com dryRun:true: devolve o que seria revertido (affectedRows, ' +
        'por tabela) e as operações posteriores que bloqueiam. Depois chame com dryRun:false e ' +
        'expectedCount = affectedRows da prévia; se divergir, nada é gravado. Bloqueado, devolve ' +
        'canUndo:false sem gravar. O undo em si não pode ser desfeito.',
      inputSchema: z.object({
        operationId: IdInput('da operação a desfazer (de list_operations ou de uma mutação)'),
        dryRun: z
          .boolean()
          .describe('true só mostra o efeito; false executa (exige expectedCount).'),
        expectedCount: z
          .int()
          .nonnegative()
          .optional()
          .describe('Obrigatório com dryRun:false: affectedRows devolvido pela prévia.'),
      }),
      outputSchema: UndoOutSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ operationId, dryRun, expectedCount }, api) => {
      if (!dryRun && expectedCount === undefined) {
        throw new ToolInputError(
          'EXPECTED_COUNT_REQUIRED',
          'undo_operation com dryRun:false exige expectedCount.',
          'Chame antes com dryRun:true e repita com expectedCount = affectedRows.',
        );
      }
      const params = { id: operationId };
      const preview = await api.call(endpoints.operationsUndo, { params, body: { dryRun: true } });
      if (dryRun || !preview.canUndo) return undoOut(preview, false);

      const previewRows = countRows(preview.reverted);
      if (previewRows !== expectedCount) {
        throw new ToolInputError(
          'EXPECTED_COUNT_MISMATCH',
          `O undo de ${operationId} reverteria ${previewRows} linhas, não ${expectedCount}. Nada foi gravado.`,
          'O estado mudou desde a prévia: rode dryRun:true de novo e confirme com o Yuri.',
        );
      }
      const res = await api.call(endpoints.operationsUndo, { params, body: { dryRun: false } });
      return undoOut(res, true);
    },
  );
}
