import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { CentsSchema, CivilDateSchema, IdSchema } from '../primitives.ts';
import {
  CursorSchema,
  InstantSchema,
  PageLimitSchema,
  pageOf,
  StatementAccountKindSchema,
} from './ledger-shared.ts';

/** Teto do conteúdo de um arquivo (caracteres; um arquivo por chamada). */
export const IMPORT_MAX_CONTENT_CHARS = 512 * 1024;

/** Teto de linhas por arquivo (acima → 422 `IMPORT_INVALID`). */
export const IMPORT_MAX_LINES = 5000;

/**
 * Formatos de arquivo aceitos em `imports.create`. `auto` detecta pelo conteúdo (cabeçalho CSV ou
 * tag `<OFX>`), nunca pela extensão.
 */
export const ImportFileFormatSchema = z.enum(['nubank_card_csv', 'nubank_account_csv', 'ofx']);
export type ImportFileFormat = z.infer<typeof ImportFileFormatSchema>;

/**
 * Origem de um lote de importação: os formatos de arquivo mais `pluggy` (sincronização automática,
 * Etapa 05; só aparece em `imports.list`, nunca é aceito em `imports.create`).
 */
export const ImportFormatSchema = z.enum([...ImportFileFormatSchema.options, 'pluggy']);
export type ImportFormat = z.infer<typeof ImportFormatSchema>;

export const CreateImportBodySchema = z.object({
  /** Nome original do arquivo. No CSV do cartão, `Nubank_AAAA-MM-DD.csv` dá o vencimento. */
  fileName: z.string().trim().min(1).max(255),
  /** Conteúdo textual do arquivo (UTF-8). Texto de extrato é dado não confiável. */
  content: z.string().min(1).max(IMPORT_MAX_CONTENT_CHARS),
  format: z.enum(['auto', ...ImportFileFormatSchema.options]).default('auto'),
  /** Conta de destino. Omitida: usa (ou cria) a conta Nubank do tipo detectado. */
  accountId: IdSchema.optional(),
  /** Vencimento da fatura (só CSV do cartão), quando o nome do arquivo não o traz. */
  dueDate: CivilDateSchema.optional(),
  /** Simula: devolve o mesmo relatório sem gravar nada (`operationId` nulo). */
  dryRun: z.boolean().default(false),
});
export type CreateImportBody = z.input<typeof CreateImportBodySchema>;

/**
 * Contagens da importação (comparação do arquivo com o que já existe):
 * - `inserted`: lançamentos novos;
 * - `restored`: voltaram do soft delete feito por uma importação anterior (`import_replaced`);
 * - `updated`: casaram com a chave mas mudaram (ex.: parcela futura redatada); a categoria fica;
 * - `unchanged`: já existiam iguais;
 * - `removed`: sumiram da fatura reexportada e foram para soft delete (`import_replaced`);
 * - `skippedUserDeleted`: o Yuri apagou antes; não voltam;
 * - `reconciled`: transferências pareadas nesta importação;
 * - `categorized`: lançamentos novos ou restaurados que chegaram categorizados (entidade, regra ou
 *   sistema);
 * - `merchantsCreated`: entidades novas criadas por chaves nunca vistas (sem categoria);
 * - `adopted`: linhas do arquivo que casaram com lançamentos já trazidos pela sincronização do
 *   Pluggy (sem duplicar; a linha passa a ter os dados do arquivo). Lote `pluggy`: lançamentos do
 *   Pluggy que adotaram linhas já importadas por arquivo (ADR 0017).
 */
export const ImportCountsSchema = z.object({
  inserted: z.int().nonnegative(),
  restored: z.int().nonnegative(),
  updated: z.int().nonnegative(),
  unchanged: z.int().nonnegative(),
  removed: z.int().nonnegative(),
  skippedUserDeleted: z.int().nonnegative(),
  reconciled: z.int().nonnegative(),
  categorized: z.int().nonnegative(),
  merchantsCreated: z.int().nonnegative(),
  adopted: z.int().nonnegative(),
});
export type ImportCounts = z.infer<typeof ImportCountsSchema>;

/** Aviso não fatal (ex.: linha ignorada, dois candidatos para a mesma transferência). */
export const ImportWarningSchema = z.object({
  code: z.string(),
  message: z.string(),
  /** Linha do arquivo (1 = cabeçalho), quando se aplica. */
  line: z.int().positive().optional(),
});
export type ImportWarning = z.infer<typeof ImportWarningSchema>;

export const ImportResultSchema = z.object({
  dryRun: z.boolean(),
  format: ImportFileFormatSchema,
  account: z.object({
    id: IdSchema,
    kind: StatementAccountKindSchema,
    name: z.string(),
    /** Criada automaticamente nesta importação ("Nubank Conta" / "Nubank Cartão"). */
    created: z.boolean(),
  }),
  /** Só CSV do cartão: a fatura do arquivo. */
  invoice: z
    .object({
      id: IdSchema,
      dueDate: CivilDateSchema,
      periodStart: CivilDateSchema,
      periodEnd: CivilDateSchema,
      created: z.boolean(),
    })
    .nullable(),
  /** Linhas válidas do arquivo e soma com sinal do domínio (para conferir totais). */
  file: z.object({
    entries: z.int().nonnegative(),
    sumCents: CentsSchema,
    firstDate: CivilDateSchema.nullable(),
    lastDate: CivilDateSchema.nullable(),
  }),
  /** Só OFX: saldo informado pelo banco (`LEDGERBAL`), gravado como âncora. */
  balanceAnchor: z.object({ date: CivilDateSchema, cents: CentsSchema }).nullable(),
  counts: ImportCountsSchema,
  warnings: z.array(ImportWarningSchema),
  /** Lote gravado; `null` em dryRun. */
  batchId: IdSchema.nullable(),
  /** Operação para `operations.undo`; `null` em dryRun. */
  operationId: IdSchema.nullable(),
});
export type ImportResult = z.infer<typeof ImportResultSchema>;

export const ImportBatchSchema = z.object({
  id: IdSchema,
  operationId: IdSchema,
  fileName: z.string(),
  format: ImportFormatSchema,
  accountId: IdSchema,
  invoiceId: IdSchema.nullable(),
  counts: ImportCountsSchema,
  warningCount: z.int().nonnegative(),
  createdAt: InstantSchema,
  /** A operação da importação foi desfeita. */
  undone: z.boolean(),
});
export type ImportBatch = z.infer<typeof ImportBatchSchema>;

export const ListImportsQuerySchema = z.object({
  accountId: IdSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: PageLimitSchema,
});
export type ListImportsQuery = z.input<typeof ListImportsQuerySchema>;

export const ImportBatchPageSchema = pageOf(ImportBatchSchema);
export type ImportBatchPage = z.infer<typeof ImportBatchPageSchema>;

export const importsCreate = defineEndpoint({
  id: 'imports.create',
  method: 'POST',
  path: '/api/imports',
  body: CreateImportBodySchema,
  response: ImportResultSchema,
  auth: 'authenticated',
  summary: 'Importa um extrato Nubank (CSV/OFX) de forma idempotente; dryRun simula.',
});

export const importsList = defineEndpoint({
  id: 'imports.list',
  method: 'GET',
  path: '/api/imports',
  query: ListImportsQuerySchema,
  response: ImportBatchPageSchema,
  auth: 'authenticated',
  summary: 'Importações feitas, da mais recente para a mais antiga.',
});
