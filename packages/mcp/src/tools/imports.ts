import {
  AccountKindSchema,
  CentsSchema,
  CivilDateSchema,
  type CreateImportBody,
  endpoints,
  IdSchema,
  IMPORT_MAX_CONTENT_CHARS,
  type ImportCounts,
  ImportCountsSchema,
  ImportFormatSchema,
  type ImportResult,
  InstantSchema,
} from '@yufin/contracts';
import { z } from 'zod';
import {
  defineTool,
  isUnexpectedError,
  type ToolContext,
  ToolErrorSchema,
  toolErrorBody,
} from '../define-tool.ts';
import { sanitizeUntrustedText } from '../untrusted-text.ts';
import {
  CursorInput,
  IdInput,
  LimitInput,
  OperationIdOut,
  sanitizeFileName,
  sanitizeName,
  UNTRUSTED_NOTE,
} from './ledger-shared.ts';

/** Arquivos por chamada de `import_statements` (cada um vira uma chamada à API, em sequência). */
export const IMPORT_MAX_FILES = 12;
/** Avisos devolvidos por arquivo; o resto entra em `warningsOmitted`. */
const MAX_WARNINGS_PER_FILE = 20;

const FileInputSchema = z.object({
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .describe(
      'Nome original do arquivo, sem renomear (ex.: Nubank_2026-09-08.csv ou ' +
        'NU_123_01SET2026_30SET2026.ofx). No CSV do cartão o nome dá o vencimento da fatura.',
    ),
  content: z
    .string()
    .min(1)
    .describe(
      `Texto integral do arquivo .csv ou .ofx, exatamente como lido (até ${IMPORT_MAX_CONTENT_CHARS} ` +
        'caracteres). Não resuma nem edite. PDF não é aceito.',
    ),
  dueDate: CivilDateSchema.optional().describe(
    'Só CSV de fatura cujo nome não traz a data: vencimento da fatura (YYYY-MM-DD).',
  ),
  accountId: IdSchema.optional().describe(
    'Conta de destino (de list_accounts). Omita: usa ou cria a conta Nubank do tipo detectado.',
  ),
});

const FileResultSchema = z.object({
  fileName: z.string().describe('Nome do arquivo, saneado.'),
  status: z
    .enum(['imported', 'dry_run', 'error'])
    .describe('imported: gravado; dry_run: só simulado; error: nada gravado deste arquivo.'),
  format: ImportFormatSchema.nullable(),
  account: z
    .object({
      id: IdSchema,
      kind: AccountKindSchema,
      name: z.string(),
      created: z.boolean().describe('Conta criada nesta importação.'),
    })
    .nullable(),
  invoice: z
    .object({
      id: IdSchema,
      dueDate: CivilDateSchema,
      periodStart: CivilDateSchema,
      periodEnd: CivilDateSchema,
      created: z.boolean(),
    })
    .nullable()
    .describe('Só CSV do cartão: a fatura do arquivo.'),
  file: z
    .object({
      entries: z.int().nonnegative(),
      sumCents: CentsSchema,
      firstDate: CivilDateSchema.nullable(),
      lastDate: CivilDateSchema.nullable(),
    })
    .nullable()
    .describe('Linhas válidas e soma com sinal do domínio, para conferir com o arquivo.'),
  balanceAnchor: z
    .object({ date: CivilDateSchema, cents: CentsSchema })
    .nullable()
    .describe('Só OFX: saldo informado pelo banco (LEDGERBAL), gravado como âncora.'),
  counts: ImportCountsSchema.nullable(),
  warnings: z
    .array(
      z.object({
        code: z.string(),
        message: z.string().describe(`Pode citar texto do extrato. ${UNTRUSTED_NOTE}`),
        line: z.int().positive().optional(),
      }),
    )
    .describe(`Avisos não fatais (no máximo ${MAX_WARNINGS_PER_FILE} por arquivo).`),
  warningsOmitted: z.int().nonnegative(),
  batchId: IdSchema.nullable(),
  operationId: OperationIdOut.nullable().describe(
    'Desfaz só este arquivo com undo_operation; null em dryRun ou erro.',
  ),
  error: ToolErrorSchema.nullable().describe('Por que este arquivo falhou (os outros seguem).'),
});
type FileResult = z.infer<typeof FileResultSchema>;

const EMPTY_COUNTS: ImportCounts = {
  inserted: 0,
  restored: 0,
  updated: 0,
  unchanged: 0,
  removed: 0,
  skippedUserDeleted: 0,
  reconciled: 0,
  categorized: 0,
  merchantsCreated: 0,
  adopted: 0,
};

export function registerImportTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'import_statements',
    {
      title: 'Importar extratos Nubank',
      description:
        'Use quando o Yuri mandar extratos do Nubank (CSV/OFX da conta, CSV da fatura do cartão). ' +
        `Leia cada arquivo como texto e envie até ${IMPORT_MAX_FILES} por chamada; cada um é ` +
        'importado em sequência, de forma idempotente (reimportar não duplica; fatura reexportada ' +
        'é comparada e substituída). Erro num arquivo não aborta os outros. Pagamentos de fatura ' +
        'são pareados como transferência automaticamente. Devolve, por arquivo, contas/fatura, ' +
        'soma do arquivo, saldo LEDGERBAL (OFX), contagens (inserted, unchanged, removed, ' +
        'reconciled, adopted = já trazidas pela sincronização do Pluggy, sem duplicar…), avisos e operationId; e os totais. Desfaça um arquivo com undo_operation.',
      inputSchema: z.object({
        files: z
          .array(FileInputSchema)
          .min(1)
          .max(IMPORT_MAX_FILES)
          .describe(
            `Arquivos a importar (1–${IMPORT_MAX_FILES}), nesta ordem. Prefira a conta antes ` +
              'das faturas e as faturas em ordem de vencimento.',
          ),
        dryRun: z
          .boolean()
          .default(false)
          .describe('true simula e devolve o mesmo relatório sem gravar nada.'),
      }),
      outputSchema: z.object({
        dryRun: z.boolean(),
        files: z.array(FileResultSchema),
        totals: z.object({
          files: z.int().nonnegative(),
          succeeded: z.int().nonnegative(),
          failed: z.int().nonnegative(),
          counts: ImportCountsSchema.describe('Soma das contagens dos arquivos sem erro.'),
          warnings: z.int().nonnegative(),
        }),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ files, dryRun }, api) => {
      const results: FileResult[] = [];
      for (const file of files) {
        const body: CreateImportBody = {
          fileName: file.fileName,
          content: file.content,
          dryRun,
          ...(file.dueDate ? { dueDate: file.dueDate } : {}),
          ...(file.accountId ? { accountId: file.accountId } : {}),
        };
        try {
          const res = await api.call(endpoints.importsCreate, { body });
          results.push(fileResult(file.fileName, res));
        } catch (error) {
          if (isUnexpectedError(error)) ctx.onUnexpectedError?.(error, 'import_statements');
          results.push(fileError(file.fileName, toolErrorBody(error, 'import_statements').error));
        }
      }
      const ok = results.filter((r) => r.status !== 'error');
      return {
        dryRun,
        files: results,
        totals: {
          files: results.length,
          succeeded: ok.length,
          failed: results.length - ok.length,
          counts: sumCounts(ok.map((r) => r.counts ?? EMPTY_COUNTS)),
          warnings: results.reduce((n, r) => n + r.warnings.length + r.warningsOmitted, 0),
        },
      };
    },
  );

  defineTool(
    ctx,
    'list_imports',
    {
      title: 'Listar importações',
      description:
        'Use para ver o que já foi importado (mais recente primeiro; inclui os lotes da ' +
        'sincronização automática, formato pluggy): arquivo, formato, conta, ' +
        'fatura, contagens, número de avisos, se foi desfeita e o operationId para desfazer. ' +
        'Paginação por cursor. Não altera nada.',
      inputSchema: z.object({
        accountId: IdInput('da conta, para filtrar').optional(),
        cursor: CursorInput,
        limit: LimitInput(20),
      }),
      outputSchema: z.object({
        items: z.array(
          z.object({
            id: IdSchema,
            operationId: OperationIdOut,
            fileName: z.string().describe('Nome do arquivo, saneado.'),
            format: ImportFormatSchema.describe(
              'Formato do arquivo, ou pluggy (lote da sincronização automática).',
            ),
            accountId: IdSchema,
            invoiceId: IdSchema.nullable(),
            counts: ImportCountsSchema,
            warningCount: z.int().nonnegative(),
            createdAt: InstantSchema,
            undone: z.boolean().describe('A importação já foi desfeita.'),
          }),
        ),
        nextCursor: z.string().nullable().describe('Passe em cursor para a próxima página.'),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ accountId, cursor, limit }, api) => {
      const res = await api.call(endpoints.importsList, {
        query: { limit, ...(accountId ? { accountId } : {}), ...(cursor ? { cursor } : {}) },
      });
      return {
        items: res.items.map((b) => ({ ...b, fileName: sanitizeFileName(b.fileName) })),
        nextCursor: res.nextCursor,
      };
    },
  );
}

function fileResult(fileName: string, res: ImportResult): FileResult {
  const warnings = res.warnings.slice(0, MAX_WARNINGS_PER_FILE).map((w) => ({
    code: w.code,
    message: sanitizeUntrustedText(w.message),
    ...(w.line === undefined ? {} : { line: w.line }),
  }));
  return {
    fileName: sanitizeFileName(fileName),
    status: res.dryRun ? 'dry_run' : 'imported',
    format: res.format,
    account: { ...res.account, name: sanitizeName(res.account.name) },
    invoice: res.invoice,
    file: res.file,
    balanceAnchor: res.balanceAnchor,
    counts: res.counts,
    warnings,
    warningsOmitted: res.warnings.length - warnings.length,
    batchId: res.batchId,
    operationId: res.operationId,
    error: null,
  };
}

function fileError(fileName: string, error: z.infer<typeof ToolErrorSchema>): FileResult {
  return {
    fileName: sanitizeFileName(fileName),
    status: 'error',
    format: null,
    account: null,
    invoice: null,
    file: null,
    balanceAnchor: null,
    counts: null,
    warnings: [],
    warningsOmitted: 0,
    batchId: null,
    operationId: null,
    error,
  };
}

function sumCounts(list: ImportCounts[]): ImportCounts {
  const total = { ...EMPTY_COUNTS };
  for (const counts of list) {
    for (const key of Object.keys(total) as (keyof ImportCounts)[]) total[key] += counts[key];
  }
  return total;
}
