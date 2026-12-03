import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { CentsSchema, CivilDateSchema, IdSchema } from '../primitives.ts';
import { CategoryColorSchema, CategoryIconSchema } from './categories.ts';
import { InstantSchema } from './ledger-shared.ts';
import { MonthSchema } from './reports.ts';

/**
 * Metas mensais (tetos de gasto) por **categoria** ou por **entidade** (Etapa 04, ADR 0016).
 *
 * Cada linha vale de `fromMonth` a `toMonth` (nulo = sem fim). Teto em vigor no mês M: a linha de
 * um mês só (`fromMonth = toMonth = M`) tem precedência; senão, a linha com `fromMonth ≤ M ≤ toMonth`.
 * - "a partir de novembro" (`budgets.set`): a linha do alvo que atravessa novembro é encerrada em
 *   outubro e as não pontuais que começam em novembro ou depois são substituídas (soft delete); as
 *   exceções de um mês (`fromMonth = toMonth`) são preservadas.
 * - "só em dezembro" (`onlyThisMonth`): cria a linha de um mês só (substitui outra do mesmo mês).
 *
 * Gasto (como em `reports.monthly`): só lançamentos `regular`, estorno abate, mês pela data.
 * Teto de categoria-grupo soma as filhas. Teto de entidade conta só os lançamentos da entidade e é
 * independente do teto da categoria dela (um gasto pode contar nos dois).
 */

export const BudgetTargetTypeSchema = z.enum(['category', 'merchant']);
export type BudgetTargetType = z.infer<typeof BudgetTargetTypeSchema>;

/** Alvo resolvido para exibição. */
export const BudgetTargetSchema = z.object({
  type: BudgetTargetTypeSchema,
  /** Id da categoria ou da entidade. */
  id: IdSchema,
  /** Nome da categoria ou apelido da entidade (texto de extrato pode vir na entidade). */
  label: z.string(),
  /** Grupo da categoria de 2º nível; `null` em grupo e em entidade. */
  parentLabel: z.string().nullable(),
  /** Cor/ícone da categoria (na entidade, os da categoria padrão dela; `null` se não tem). */
  color: CategoryColorSchema.nullable(),
  icon: CategoryIconSchema.nullable(),
  /** O alvo foi apagado (ou fundido) depois de a meta ser criada. */
  deleted: z.boolean(),
});
export type BudgetTarget = z.infer<typeof BudgetTargetSchema>;

export const BudgetSchema = z.object({
  id: IdSchema,
  target: BudgetTargetSchema,
  /** Teto do mês (centavos ≥ 0). */
  amountCents: CentsSchema,
  fromMonth: MonthSchema,
  /** `null` = sem fim. */
  toMonth: MonthSchema.nullable(),
  notes: z.string().nullable(),
  createdAt: InstantSchema,
  updatedAt: InstantSchema,
});
export type Budget = z.infer<typeof BudgetSchema>;

export const ListBudgetsQuerySchema = z.object({
  /**
   * Só as metas em vigor neste mês (uma por alvo, já resolvida). Sem `month`: todas as linhas vivas
   * (histórico de tetos), por alvo e `fromMonth`.
   */
  month: MonthSchema.optional(),
  targetType: BudgetTargetTypeSchema.optional(),
});
export type ListBudgetsQuery = z.input<typeof ListBudgetsQuerySchema>;

export const BudgetListSchema = z.object({ items: z.array(BudgetSchema) });
export type BudgetList = z.infer<typeof BudgetListSchema>;

/** Alvo na entrada: categoria (de gasto) ou entidade, por id. */
export const BudgetTargetInputSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('category'), categoryId: IdSchema }),
  z.object({ type: z.literal('merchant'), merchantId: IdSchema }),
]);
export type BudgetTargetInput = z.input<typeof BudgetTargetInputSchema>;

/** Teto máximo aceito por meta (R$ 1 milhão), contra erro de digitação. */
export const BUDGET_MAX_CENTS = 100_000_000;

/**
 * Define o teto de um alvo. Categoria precisa ser de gasto (`expense`/`fee`, não de sistema
 * `transferencia`/`movimento_divida`) e viva; entidade, viva → 422 `BUDGET_TARGET_INVALID`.
 * Inexistente → 404.
 */
export const SetBudgetBodySchema = z.object({
  target: BudgetTargetInputSchema,
  amountCents: CentsSchema.min(0).max(BUDGET_MAX_CENTS),
  /** Mês de início (padrão: o mês corrente em America/Sao_Paulo). */
  fromMonth: MonthSchema.optional(),
  /** Vale só para `fromMonth` (exceção de um mês; tem precedência sobre a linha "a partir de"). */
  onlyThisMonth: z.boolean().default(false),
  notes: z.string().trim().max(500).nullable().default(null),
  /** Simula: devolve o resultado sem gravar (`operationId` nulo). */
  dryRun: z.boolean().default(false),
});
export type SetBudgetBody = z.input<typeof SetBudgetBodySchema>;

export const SetBudgetResultSchema = z.object({
  dryRun: z.boolean(),
  budget: BudgetSchema,
  /** Linhas anteriores do alvo encerradas no mês antes de `fromMonth` (já com o novo `toMonth`). */
  closed: z.array(BudgetSchema),
  /**
   * Linhas do alvo substituídas (soft delete). "A partir de": as não pontuais que começavam em
   * `fromMonth` ou depois (exceções de um mês ficam). "Só em": a exceção do mesmo mês.
   */
  replaced: z.array(BudgetSchema),
  operationId: IdSchema.nullable(),
});
export type SetBudgetResult = z.infer<typeof SetBudgetResultSchema>;

export const BudgetIdParamsSchema = z.object({ id: IdSchema });

/**
 * Sem `fromMonth`: apaga a linha (soft delete). Com `fromMonth`: encerra a meta a partir desse mês
 * (`toMonth = fromMonth − 1`); se `fromMonth ≤ fromMonth` da linha, apaga. Linha que já termina
 * antes de `fromMonth` → 400 `BAD_REQUEST`.
 */
export const DeleteBudgetQuerySchema = z.object({ fromMonth: MonthSchema.optional() });
export type DeleteBudgetQuery = z.input<typeof DeleteBudgetQuerySchema>;

export const DeleteBudgetResultSchema = z.object({
  budget: BudgetSchema,
  /** `true` = apagada; `false` = encerrada (`toMonth` preenchido). */
  deleted: z.boolean(),
  operationId: IdSchema,
});
export type DeleteBudgetResult = z.infer<typeof DeleteBudgetResultSchema>;

/**
 * Status de uma meta no mês:
 * - `ok`: abaixo de 80% e dentro do ritmo;
 * - `attention`: 80% do teto ou acima do ritmo do mês (`expectedCents`);
 * - `over`: gasto ≥ teto (mês corrente) ou > teto (mês fechado);
 * - `achieved`: mês fechado dentro do teto (gastar exatamente o teto conta como atingida);
 * - `upcoming`: mês futuro.
 */
export const BudgetStatusKindSchema = z.enum(['ok', 'attention', 'over', 'achieved', 'upcoming']);
export type BudgetStatusKind = z.infer<typeof BudgetStatusKindSchema>;

export const BudgetStatusQuerySchema = z.object({
  /** Padrão: o mês corrente em America/Sao_Paulo. */
  month: MonthSchema.optional(),
});
export type BudgetStatusQuery = z.input<typeof BudgetStatusQuerySchema>;

export const BudgetStatusItemSchema = z.object({
  budgetId: IdSchema,
  target: BudgetTargetSchema,
  limitCents: CentsSchema,
  /** Gasto no mês (magnitude; estorno abate, pode ficar negativo). */
  spentCents: CentsSchema,
  /**
   * Parte do gasto vinda de **parcelas antigas**: lançamentos de parcela k/N com k ≥ 2 (compras de
   * meses anteriores, dívida já comprometida). A 1ª parcela (1/N) conta como compra nova.
   */
  committedCents: CentsSchema,
  /** Compras novas do mês: `spentCents − committedCents` (pode ficar negativo com estorno). */
  newSpentCents: CentsSchema,
  /**
   * Ritmo esperado até hoje: teto × dia ÷ dias do mês (mês fechado = teto; futuro = 0). O ritmo só
   * alerta a partir do dia 5 e com diferença ≥ 5% do teto.
   */
  expectedCents: CentsSchema,
  /** Teto − gasto (negativo = estourou). */
  remainingCents: CentsSchema,
  /** max(0, gasto) ÷ teto (1 = 100%). Teto zero: 1 se gastou algo, senão 0. */
  usedRatio: z.number(),
  /**
   * Dias que faltam no mês, **contando hoje** (mês corrente: dia 1 → dias do mês, último dia → 1;
   * mês fechado: 0; mês futuro: dias do mês).
   */
  daysLeft: z.int().nonnegative(),
  /**
   * Quanto dá por dia até o fim do mês: ⌊`remainingCents` ÷ `daysLeft`⌋. Só no mês corrente e com
   * disponível > 0; senão `null` (mês fechado, futuro, no teto ou estourado).
   */
  perDayCents: CentsSchema.nullable(),
  status: BudgetStatusKindSchema,
  /** Explicação em português (para o Claude repassar ao Yuri). */
  reason: z.string(),
});
export type BudgetStatusItem = z.infer<typeof BudgetStatusItemSchema>;

/** Categoria resolvida para exibição na lista "Sem limite". */
export const BudgetCategoryLabelSchema = z.object({
  id: IdSchema,
  label: z.string(),
  /** Grupo de 1º nível, quando é categoria de 2º nível; `null` no grupo. */
  parentLabel: z.string().nullable(),
  color: CategoryColorSchema.nullable(),
  icon: CategoryIconSchema.nullable(),
});
export type BudgetCategoryLabel = z.infer<typeof BudgetCategoryLabelSchema>;

/** Gasto do mês numa categoria de despesa que nenhum teto de categoria cobre. */
export const UncappedSpendingSchema = z.object({
  /** Filha (ou o grupo, para lançamento direto nele). */
  category: BudgetCategoryLabelSchema,
  /** Gasto líquido do mês (> 0). */
  cents: CentsSchema,
  count: z.int().nonnegative(),
});
export type UncappedSpending = z.infer<typeof UncappedSpendingSchema>;

export const BudgetStatusSchema = z.object({
  month: MonthSchema,
  /** Data civil de referência (hoje em America/Sao_Paulo). */
  today: CivilDateSchema,
  /** Dia usado no ritmo (mês corrente: hoje; fechado: último dia; futuro: 0). */
  dayOfMonth: z.int().nonnegative(),
  daysInMonth: z.int().positive(),
  /** Ordem: estouradas, em atenção, e o resto por `usedRatio` decrescente. */
  items: z.array(BudgetStatusItemSchema),
  /**
   * "Livre nos limites": soma dos disponíveis **positivos** dos tetos de **categoria** (tetos de
   * entidade não entram, para não contar o mesmo gasto duas vezes; teto no pai e na filha conta só
   * o pai). Nunca negativo.
   */
  freeTotalCents: CentsSchema,
  /**
   * "Sem limite": gasto do mês por categoria de despesa sem teto próprio nem do pai (tetos de
   * entidade não cobrem categoria), em ordem decrescente. Sem encargos, transferências, Caixinha,
   * pagamento de fatura e movimento de dívida; só gasto líquido > 0.
   */
  uncapped: z.array(UncappedSpendingSchema),
  /** Gasto do mês sem categoria (saídas `regular` não categorizadas; fora de `uncapped`). */
  uncategorizedCents: CentsSchema,
  /** Contagem por status. */
  counts: z.object({
    total: z.int().nonnegative(),
    ok: z.int().nonnegative(),
    attention: z.int().nonnegative(),
    over: z.int().nonnegative(),
    achieved: z.int().nonnegative(),
    upcoming: z.int().nonnegative(),
  }),
});
export type BudgetStatus = z.infer<typeof BudgetStatusSchema>;

export const budgetsList = defineEndpoint({
  id: 'budgets.list',
  method: 'GET',
  path: '/api/budgets',
  query: ListBudgetsQuerySchema,
  response: BudgetListSchema,
  auth: 'authenticated',
  summary: 'Metas mensais (tetos) por categoria ou entidade; com month, só as em vigor no mês.',
});

export const budgetsSet = defineEndpoint({
  id: 'budgets.set',
  method: 'POST',
  path: '/api/budgets',
  body: SetBudgetBodySchema,
  response: SetBudgetResultSchema,
  auth: 'authenticated',
  summary: 'Define o teto de uma categoria ou entidade a partir de um mês (ou só nele); dryRun.',
});

export const budgetsDelete = defineEndpoint({
  id: 'budgets.delete',
  method: 'DELETE',
  path: '/api/budgets/:id',
  params: BudgetIdParamsSchema,
  query: DeleteBudgetQuerySchema,
  response: DeleteBudgetResultSchema,
  auth: 'authenticated',
  summary: 'Apaga uma meta, ou a encerra a partir de um mês (fromMonth).',
});

export const budgetsStatus = defineEndpoint({
  id: 'budgets.status',
  method: 'GET',
  path: '/api/budgets/status',
  query: BudgetStatusQuerySchema,
  response: BudgetStatusSchema,
  auth: 'authenticated',
  summary:
    'Andamento das metas no mês: gasto × teto (parcelas antigas × novas), disponível, por dia, ' +
    'status; livre nos limites e gasto sem limite.',
});
