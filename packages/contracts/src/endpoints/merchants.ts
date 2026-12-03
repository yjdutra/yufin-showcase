import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { CentsSchema, CivilDateSchema, IdSchema } from '../primitives.ts';
import { CategoryRefSchema } from './categories.ts';
import { CursorSchema, InstantSchema, PageLimitSchema, pageOf } from './ledger-shared.ts';

/**
 * Entidade financeira (estabelecimento, pessoa, empresa, órgão) com **apelido** escolhido pelo
 * Yuri (`displayName`, ex.: "Uber" para "Dl*Uberrides"). Várias grafias do extrato apontam para a
 * mesma entidade por `aliases` (chave normalizada do domínio; Pix: `PIX:<NOME>`). A importação liga
 * cada lançamento à entidade; chave nova cria a entidade sem categoria.
 *
 * Categoria efetiva de um lançamento: manual > categoria da entidade > regra > sem categoria.
 */
export const MerchantKindSchema = z.enum(['business', 'person', 'government', 'unknown']);
export type MerchantKind = z.infer<typeof MerchantKindSchema>;

/** Referência compacta (no item de lançamento e nos relatórios). */
export const MerchantRefSchema = z.object({
  id: IdSchema,
  displayName: z.string(),
  kind: MerchantKindSchema,
});
export type MerchantRef = z.infer<typeof MerchantRefSchema>;

export const MerchantSchema = z.object({
  id: IdSchema,
  /** Apelido (padrão: a descrição limpa do 1º lançamento; texto de extrato, não confiável). */
  displayName: z.string(),
  kind: MerchantKindSchema,
  /** Categoria padrão: os lançamentos não manuais da entidade a seguem. */
  category: CategoryRefSchema.nullable(),
  notes: z.string().nullable(),
  isEssential: z.boolean(),
  /** Chaves normalizadas que apontam para esta entidade. */
  aliases: z.array(z.string()),
  /** Uma descrição original recente (texto bruto do extrato: **dado não confiável**). */
  sampleDescription: z.string().nullable(),
  /** Lançamentos vivos ligados (todos os tipos; no período, se filtrado). */
  count: z.int().nonnegative(),
  /**
   * Σ dos lançamentos `regular` (com sinal: negativo = gasto; no período, se filtrado). A lista
   * ordena por |total| decrescente.
   */
  totalCents: CentsSchema,
  /** Lançamentos `regular` sem categoria. */
  uncategorizedCount: z.int().nonnegative(),
  firstDate: CivilDateSchema.nullable(),
  lastDate: CivilDateSchema.nullable(),
  /** Entidade para a qual esta foi fundida (só aparece com `includeDeleted`). */
  mergedIntoId: IdSchema.nullable(),
  deletedAt: InstantSchema.nullable(),
  createdAt: InstantSchema,
  updatedAt: InstantSchema,
});
export type Merchant = z.infer<typeof MerchantSchema>;

export const ListMerchantsQuerySchema = z.object({
  /** Busca no apelido e nas chaves (sem acento/caixa). */
  q: z.string().trim().min(1).max(200).optional(),
  /** Só entidades sem categoria que têm ao menos um lançamento `regular` sem categoria. */
  uncategorized: z.stringbool().optional(),
  /** Categoria padrão (um grupo inclui as filhas). */
  categoryId: IdSchema.optional(),
  kind: MerchantKindSchema.optional(),
  /** Período dos totais (inclusivo); com período, só entidades com lançamento nele. */
  from: CivilDateSchema.optional(),
  to: CivilDateSchema.optional(),
  includeDeleted: z.stringbool().default(false),
  cursor: CursorSchema.optional(),
  limit: PageLimitSchema,
});
export type ListMerchantsQuery = z.input<typeof ListMerchantsQuerySchema>;

export const MerchantPageSchema = pageOf(MerchantSchema);
export type MerchantPage = z.infer<typeof MerchantPageSchema>;

export const MerchantIdParamsSchema = z.object({ id: IdSchema });

const MerchantPatchShape = {
  displayName: z.string().trim().min(1).max(80).optional(),
  /** `null` tira a categoria padrão (os lançamentos que a seguiam voltam para regra/sem). */
  categoryId: IdSchema.nullable().optional(),
  kind: MerchantKindSchema.optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  isEssential: z.boolean().optional(),
};

const atLeastOne = (b: Record<string, unknown>) =>
  Object.entries(b).some(([k, v]) => k !== 'id' && v !== undefined);

/**
 * Trocar `categoryId` reclassifica, na mesma operação, os lançamentos `regular` da entidade que não
 * são manuais. Categoria `transfer`/`debt` → 422 `CATEGORY_INVALID`.
 */
export const UpdateMerchantBodySchema = z
  .object(MerchantPatchShape)
  .refine(atLeastOne, { message: 'Informe ao menos um campo.' });
export type UpdateMerchantBody = z.input<typeof UpdateMerchantBodySchema>;

export const MerchantMutationResultSchema = z.object({
  merchant: MerchantSchema,
  /** Lançamentos que mudaram de categoria. */
  recategorized: z.int().nonnegative(),
  operationId: IdSchema,
});
export type MerchantMutationResult = z.infer<typeof MerchantMutationResultSchema>;

/** Teto de itens por chamada de `merchants.bulkUpdate`. */
export const MERCHANTS_BULK_MAX = 200;

/** Várias entidades numa única operação (um undo para tudo). Id repetido → 400. */
export const BulkUpdateMerchantsBodySchema = z.object({
  items: z
    .array(
      z
        .object({ id: IdSchema, ...MerchantPatchShape })
        .refine(atLeastOne, { message: 'Informe ao menos um campo além do id.' }),
    )
    .min(1)
    .max(MERCHANTS_BULK_MAX)
    .refine((items) => new Set(items.map((i) => i.id)).size === items.length, {
      message: 'Entidade repetida na lista.',
    }),
  /** Simula: devolve o mesmo resultado sem gravar (`operationId` nulo). */
  dryRun: z.boolean().default(false),
});
export type BulkUpdateMerchantsBody = z.input<typeof BulkUpdateMerchantsBodySchema>;

export const BulkUpdateMerchantsResultSchema = z.object({
  dryRun: z.boolean(),
  items: z.array(z.object({ merchant: MerchantSchema, recategorized: z.int().nonnegative() })),
  /** Σ `recategorized`. */
  recategorized: z.int().nonnegative(),
  operationId: IdSchema.nullable(),
});
export type BulkUpdateMerchantsResult = z.infer<typeof BulkUpdateMerchantsResultSchema>;

/**
 * Funde `sourceIds` em `targetId`: chaves e lançamentos passam para o alvo; as origens vão para
 * soft delete (`mergedIntoId`). Lançamentos não manuais seguem a categoria do alvo (ou, se o alvo
 * não tem, a primeira origem com categoria passa a ser a do alvo).
 */
export const MergeMerchantsBodySchema = z
  .object({
    targetId: IdSchema,
    sourceIds: z.array(IdSchema).min(1).max(50),
    dryRun: z.boolean().default(false),
  })
  .refine((b) => !b.sourceIds.includes(b.targetId), {
    message: 'O alvo não pode estar entre as origens.',
  })
  .refine((b) => new Set(b.sourceIds).size === b.sourceIds.length, {
    message: 'Origem repetida.',
  });
export type MergeMerchantsBody = z.input<typeof MergeMerchantsBodySchema>;

export const MergeMerchantsResultSchema = z.object({
  dryRun: z.boolean(),
  merchant: MerchantSchema,
  aliasesMoved: z.int().nonnegative(),
  transactionsMoved: z.int().nonnegative(),
  recategorized: z.int().nonnegative(),
  operationId: IdSchema.nullable(),
});
export type MergeMerchantsResult = z.infer<typeof MergeMerchantsResultSchema>;

export const merchantsList = defineEndpoint({
  id: 'merchants.list',
  method: 'GET',
  path: '/api/merchants',
  query: ListMerchantsQuerySchema,
  response: MerchantPageSchema,
  auth: 'authenticated',
  summary:
    'Entidades (estabelecimentos, pessoas) com apelido, categoria e totais; ordem por |total|.',
});

export const merchantsGet = defineEndpoint({
  id: 'merchants.get',
  method: 'GET',
  path: '/api/merchants/:id',
  params: MerchantIdParamsSchema,
  response: MerchantSchema,
  auth: 'authenticated',
  summary: 'Uma entidade (os lançamentos vêm de transactions.list com merchantId).',
});

export const merchantsUpdate = defineEndpoint({
  id: 'merchants.update',
  method: 'PATCH',
  path: '/api/merchants/:id',
  params: MerchantIdParamsSchema,
  body: UpdateMerchantBodySchema,
  response: MerchantMutationResultSchema,
  auth: 'authenticated',
  summary: 'Altera apelido, categoria padrão, tipo ou notas de uma entidade.',
});

export const merchantsBulkUpdate = defineEndpoint({
  id: 'merchants.bulkUpdate',
  method: 'POST',
  path: '/api/merchants/bulk-update',
  body: BulkUpdateMerchantsBodySchema,
  response: BulkUpdateMerchantsResultSchema,
  auth: 'authenticated',
  summary:
    'Altera várias entidades numa operação (apelido, categoria, tipo, notas); dryRun simula.',
});

export const merchantsMerge = defineEndpoint({
  id: 'merchants.merge',
  method: 'POST',
  path: '/api/merchants/merge',
  body: MergeMerchantsBodySchema,
  response: MergeMerchantsResultSchema,
  auth: 'authenticated',
  summary: 'Funde entidades (mesmo estabelecimento com grafias diferentes); dryRun simula.',
});
