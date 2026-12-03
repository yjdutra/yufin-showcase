import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { CentsSchema, CivilDateSchema, IdSchema } from '../primitives.ts';
import { CategoryRefSchema } from './categories.ts';
import { AccountKindSchema, InstantSchema, StatementAccountKindSchema } from './ledger-shared.ts';

/**
 * Tipo de conta na entrada da regra: só contas com extrato. Aceita o tipo amplo e recusa `savings`
 * na validação (400), para o cliente poder repassar `AccountKind` sem conversão.
 */
const RuleAccountKindInputSchema = AccountKindSchema.refine((k) => k !== 'savings', {
  message: 'Regra só vale para checking ou credit_card.',
});

/**
 * Regra de categoria (secundária à categoria da entidade): padrão sobre a chave normalizada da
 * descrição (`equals` = chave inteira; `prefix` = começo, em fronteira de palavra; `contains` =
 * trecho). Vale só para lançamento `regular` sem categoria manual/sistema e cuja entidade não tem
 * categoria. Ordem (`matchRule` do domínio): `priority` crescente; empate → `equals`, `prefix`,
 * `contains`; depois o padrão mais longo. A primeira que casar vence.
 */
export const RuleMatchTypeSchema = z.enum(['equals', 'prefix', 'contains']);
export type RuleMatchType = z.infer<typeof RuleMatchTypeSchema>;

/** Sinal do valor: `negative` = sai dinheiro, `positive` = entra; `null` = qualquer. */
export const RuleSignSchema = z.enum(['negative', 'positive']);
export type RuleSign = z.infer<typeof RuleSignSchema>;

export const CategoryRuleSchema = z.object({
  id: IdSchema,
  category: CategoryRefSchema,
  matchType: RuleMatchTypeSchema,
  /** Já normalizado (`normalizeRulePattern`: `[A-Z0-9 ]`, sem acento, espaços simples). */
  pattern: z.string(),
  sign: RuleSignSchema.nullable(),
  /** Só lançamentos deste tipo de conta; `null` = qualquer. */
  accountKind: StatementAccountKindSchema.nullable(),
  priority: z.int(),
  createdAt: InstantSchema,
  updatedAt: InstantSchema,
});
export type CategoryRule = z.infer<typeof CategoryRuleSchema>;

export const ListCategoryRulesQuerySchema = z.object({
  categoryId: IdSchema.optional(),
});
export type ListCategoryRulesQuery = z.input<typeof ListCategoryRulesQuerySchema>;

/** Ordem de avaliação. */
export const CategoryRuleListSchema = z.object({ items: z.array(CategoryRuleSchema) });
export type CategoryRuleList = z.infer<typeof CategoryRuleListSchema>;

export const CategoryRuleIdParamsSchema = z.object({ id: IdSchema });

const PatternSchema = z.string().trim().min(2).max(120);

/**
 * Upsert: se já existe regra viva com o mesmo `(matchType, pattern normalizado, sign, accountKind)`,
 * troca a categoria (e a prioridade, se informada) em vez de duplicar (`created: false`). Não aplica nos
 * lançamentos existentes: use `categoryRules.apply`.
 */
export const UpsertCategoryRuleBodySchema = z.object({
  categoryId: IdSchema,
  matchType: RuleMatchTypeSchema,
  pattern: PatternSchema,
  sign: RuleSignSchema.nullable().default(null),
  accountKind: RuleAccountKindInputSchema.nullable().default(null),
  /** Padrão 100 (menor = avaliada antes). */
  priority: z.int().min(0).max(10_000).optional(),
});
export type UpsertCategoryRuleBody = z.input<typeof UpsertCategoryRuleBodySchema>;

export const UpdateCategoryRuleBodySchema = z
  .object({
    categoryId: IdSchema.optional(),
    matchType: RuleMatchTypeSchema.optional(),
    pattern: PatternSchema.optional(),
    sign: RuleSignSchema.nullable().optional(),
    accountKind: RuleAccountKindInputSchema.nullable().optional(),
    priority: z.int().min(0).max(10_000).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), {
    message: 'Informe ao menos um campo.',
  });
export type UpdateCategoryRuleBody = z.input<typeof UpdateCategoryRuleBodySchema>;

export const CategoryRuleMutationResultSchema = z.object({
  rule: CategoryRuleSchema,
  /** Só no upsert: `false` quando atualizou uma regra igual. */
  created: z.boolean(),
  operationId: IdSchema,
});
export type CategoryRuleMutationResult = z.infer<typeof CategoryRuleMutationResultSchema>;

/** Teto de lançamentos alterados por chamada de `categoryRules.apply`. */
export const RULES_APPLY_MAX = 5000;

/**
 * Reaplica as regras nos lançamentos existentes. Nunca toca categoria manual nem lançamento cuja
 * entidade tem categoria.
 * - `uncategorized`: só os sem categoria;
 * - `nonManual`: também reavalia os que vieram de regra (ex.: depois de editar uma regra).
 * Fora de `dryRun`, `expectedCount` (= `changed` da prévia) é obrigatório; divergiu → 409
 * `EXPECTED_COUNT_MISMATCH`, nada gravado. Acima de `RULES_APPLY_MAX` → 422 `BULK_LIMIT_EXCEEDED`.
 */
export const ApplyCategoryRulesBodySchema = z
  .object({
    scope: z.enum(['uncategorized', 'nonManual']).default('uncategorized'),
    from: CivilDateSchema.optional(),
    to: CivilDateSchema.optional(),
    /** Só estas regras (padrão: todas). */
    ruleIds: z.array(IdSchema).min(1).max(200).optional(),
    dryRun: z.boolean().default(true),
    expectedCount: z.int().nonnegative().optional(),
  })
  .refine((b) => b.dryRun || b.expectedCount !== undefined, {
    message: 'expectedCount é obrigatório fora de dryRun.',
    path: ['expectedCount'],
  });
export type ApplyCategoryRulesBody = z.input<typeof ApplyCategoryRulesBodySchema>;

export const ApplyCategoryRulesResultSchema = z.object({
  dryRun: z.boolean(),
  /** Lançamentos avaliados (no escopo). */
  evaluated: z.int().nonnegative(),
  /** Lançamentos cuja categoria muda (ou mudaria). */
  changed: z.int().nonnegative(),
  /** Por categoria de destino (`null` = regra deixou de casar e o lançamento ficou sem categoria). */
  byCategory: z.array(
    z.object({
      category: CategoryRefSchema.nullable(),
      count: z.int().nonnegative(),
      totalCents: CentsSchema,
    }),
  ),
  operationId: IdSchema.nullable(),
});
export type ApplyCategoryRulesResult = z.infer<typeof ApplyCategoryRulesResultSchema>;

export const categoryRulesList = defineEndpoint({
  id: 'categoryRules.list',
  method: 'GET',
  path: '/api/category-rules',
  query: ListCategoryRulesQuerySchema,
  response: CategoryRuleListSchema,
  auth: 'authenticated',
  summary: 'Regras de categoria em ordem de avaliação.',
});

export const categoryRulesUpsert = defineEndpoint({
  id: 'categoryRules.upsert',
  method: 'POST',
  path: '/api/category-rules',
  body: UpsertCategoryRuleBodySchema,
  response: CategoryRuleMutationResultSchema,
  auth: 'authenticated',
  summary: 'Cria (ou atualiza, se igual) uma regra de categoria por padrão de descrição.',
});

export const categoryRulesUpdate = defineEndpoint({
  id: 'categoryRules.update',
  method: 'PATCH',
  path: '/api/category-rules/:id',
  params: CategoryRuleIdParamsSchema,
  body: UpdateCategoryRuleBodySchema,
  response: CategoryRuleMutationResultSchema,
  auth: 'authenticated',
  summary: 'Altera uma regra de categoria.',
});

export const categoryRulesDelete = defineEndpoint({
  id: 'categoryRules.delete',
  method: 'DELETE',
  path: '/api/category-rules/:id',
  params: CategoryRuleIdParamsSchema,
  response: CategoryRuleMutationResultSchema,
  auth: 'authenticated',
  summary: 'Apaga (soft delete) uma regra; os lançamentos já categorizados por ela ficam.',
});

export const categoryRulesApply = defineEndpoint({
  id: 'categoryRules.apply',
  method: 'POST',
  path: '/api/category-rules/apply',
  body: ApplyCategoryRulesBodySchema,
  response: ApplyCategoryRulesResultSchema,
  auth: 'authenticated',
  summary: 'Reaplica as regras nos lançamentos existentes (dryRun padrão; exige expectedCount).',
});
