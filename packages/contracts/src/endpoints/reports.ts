import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { CentsSchema, CivilDateSchema, IdSchema } from '../primitives.ts';
import { CategoryRefSchema } from './categories.ts';
import { MerchantRefSchema } from './merchants.ts';

/**
 * Relatórios (Marco B). Regras (ADR 0012): só lançamentos `regular` entram em gastos e receitas;
 * transferência (pagamento de fatura, Pix no crédito do cartão) e movimento de dívida ficam fora.
 * Competência = data do lançamento. Valores de gasto/receita vêm em **magnitude** (≥ 0 no caso
 * normal): um estorno abate a categoria da compra; uma categoria pode ficar negativa.
 */

/** Mês civil `AAAA-MM`. */
export const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use AAAA-MM.');
export type Month = z.infer<typeof MonthSchema>;

/** Total de uma categoria no relatório. */
export const CategoryAmountSchema = z.object({
  category: CategoryRefSchema,
  /** Magnitude (gasto ou receita, conforme a lista). */
  cents: CentsSchema,
  count: z.int().nonnegative(),
});
export type CategoryAmount = z.infer<typeof CategoryAmountSchema>;

/** Grupo de 1º nível com as filhas (a soma das filhas + o lançado direto no grupo = `cents`). */
export const CategoryGroupAmountSchema = CategoryAmountSchema.extend({
  children: z.array(CategoryAmountSchema),
});
export type CategoryGroupAmount = z.infer<typeof CategoryGroupAmountSchema>;

export const MonthlyReportQuerySchema = z.object({ month: MonthSchema });
export type MonthlyReportQuery = z.input<typeof MonthlyReportQuerySchema>;

export const MonthlyReportSchema = z.object({
  month: MonthSchema,
  from: CivilDateSchema,
  to: CivilDateSchema,
  /** Gastos do mês (inclui encargos), líquidos de estornos. */
  expensesCents: CentsSchema,
  incomeCents: CentsSchema,
  /** Receitas − gastos. */
  netCents: CentsSchema,
  /** Encargos (`encargos.*`), já incluídos em `expensesCents`. */
  feesCents: CentsSchema,
  /** Lançamentos `regular` do mês. */
  transactionCount: z.int().nonnegative(),
  /** Grupos de gasto, do maior para o menor (sem "sem categoria"). */
  expensesByCategory: z.array(CategoryGroupAmountSchema),
  /** Grupos de receita, do maior para o menor. */
  incomeByCategory: z.array(CategoryGroupAmountSchema),
  /**
   * `regular` sem categoria (ou "A classificar"): as saídas já estão somadas em gastos; as entradas
   * ficam **pendentes** e não somam em receitas ("Crédito em conta" não é receita por padrão).
   */
  uncategorized: z.object({
    /** Saídas + entradas sem categoria. */
    count: z.int().nonnegative(),
    expensesCents: CentsSchema,
    inflowCount: z.int().nonnegative(),
    inflowCents: CentsSchema,
  }),
  /** Entidades com mais gasto no mês (até 10). */
  topMerchants: z.array(
    z.object({ merchant: MerchantRefSchema, cents: CentsSchema, count: z.int().nonnegative() }),
  ),
});
export type MonthlyReport = z.infer<typeof MonthlyReportSchema>;

export const OverviewQuerySchema = z.object({
  /** Quantidade de meses (padrão 6). */
  months: z.coerce.number().int().min(1).max(24).default(6),
  /** Último mês (padrão: o mês corrente em America/Sao_Paulo). */
  until: MonthSchema.optional(),
});
export type OverviewQuery = z.input<typeof OverviewQuerySchema>;

export const OverviewMonthSchema = z.object({
  month: MonthSchema,
  expensesCents: CentsSchema,
  incomeCents: CentsSchema,
  netCents: CentsSchema,
  feesCents: CentsSchema,
  transactionCount: z.int().nonnegative(),
  uncategorizedCount: z.int().nonnegative(),
});
export type OverviewMonth = z.infer<typeof OverviewMonthSchema>;

/** Meses do mais antigo para o mais recente (mês sem lançamento vem zerado). */
export const OverviewSchema = z.object({ months: z.array(OverviewMonthSchema) });
export type Overview = z.infer<typeof OverviewSchema>;

/**
 * Período do custo do Pix no crédito: `month` **ou** `from`+`to`. O Pix enviado (conta) define a
 * competência; as linhas "Pix no Crédito" do cartão que o financiaram podem estar em faturas
 * posteriores (parcelas).
 */
export const PixCreditCostQuerySchema = z
  .object({
    month: MonthSchema.optional(),
    from: CivilDateSchema.optional(),
    to: CivilDateSchema.optional(),
  })
  .refine(
    (q) =>
      (q.month !== undefined && q.from === undefined && q.to === undefined) ||
      (q.month === undefined && q.from !== undefined && q.to !== undefined && q.from <= q.to),
    { message: 'Informe month, ou from e to (from ≤ to).' },
  );
export type PixCreditCostQuery = z.input<typeof PixCreditCostQuerySchema>;

/** Custo em pontos-base (1% = 100) sobre o principal; `null` sem principal. */
const BpsSchema = z.int().nullable();

/** `pix_credit`: Pix no crédito; `limit_conversion`: limite convertido em saldo ("Crédito em conta"). */
export const PixCostSourceSchema = z.enum(['pix_credit', 'limit_conversion']);
export type PixCostSource = z.infer<typeof PixCostSourceSchema>;

const PixCostTotalsShape = {
  /** Σ Pix enviados (o que chegou ao favorecido) ou créditos em conta. */
  principalCents: CentsSchema,
  /** Σ das linhas "Pix no Crédito" do cartão casadas (todas as parcelas importadas). */
  chargedCents: CentsSchema,
  /** `chargedCents − principalCents`: quanto o Pix no crédito custou. */
  costCents: CentsSchema,
  costRateBps: BpsSchema,
};

export const PixCreditCostItemSchema = z.object({
  source: PixCostSourceSchema,
  /** O "Transferência enviada pelo Pix" da conta (ou o "Crédito em conta", no limite convertido). */
  pixTransactionId: IdSchema,
  date: CivilDateSchema,
  merchant: MerchantRefSchema.nullable(),
  /** Nome do favorecido como veio do extrato (normalizado): **dado não confiável**. */
  payee: z.string(),
  ...PixCostTotalsShape,
  /** 1 = à vista. */
  installmentCount: z.int().positive(),
  cardTransactionIds: z.array(IdSchema),
  /** `false` quando faltam parcelas (faturas futuras ainda não importadas; valor estimado). */
  complete: z.boolean(),
  /** Data da 1ª linha no cartão. */
  firstCardDate: CivilDateSchema,
});
export type PixCreditCostItem = z.infer<typeof PixCreditCostItemSchema>;

export const PixCreditCostSchema = z.object({
  from: CivilDateSchema,
  to: CivilDateSchema,
  ...PixCostTotalsShape,
  count: z.int().nonnegative(),
  /** Por favorecido, do maior custo para o menor. */
  byPayee: z.array(
    z.object({
      source: PixCostSourceSchema,
      merchant: MerchantRefSchema.nullable(),
      payee: z.string(),
      count: z.int().nonnegative(),
      ...PixCostTotalsShape,
    }),
  ),
  items: z.array(PixCreditCostItemSchema),
  /** O que não casou (no período): Pix financiado sem linha no cartão e vice-versa. */
  unmatched: z.object({
    pixTransactionIds: z.array(IdSchema),
    cardTransactionIds: z.array(IdSchema),
  }),
  /** Premissas do cálculo (para o Claude explicar ao Yuri). */
  assumptions: z.array(z.string()),
  warnings: z.array(z.object({ code: z.string(), message: z.string() })),
});
export type PixCreditCost = z.infer<typeof PixCreditCostSchema>;

export const reportsMonthly = defineEndpoint({
  id: 'reports.monthly',
  method: 'GET',
  path: '/api/reports/monthly',
  query: MonthlyReportQuerySchema,
  response: MonthlyReportSchema,
  auth: 'authenticated',
  summary:
    'Resumo do mês: gastos (sem transferências), receitas, encargos, por categoria e entidades.',
});

export const reportsOverview = defineEndpoint({
  id: 'reports.overview',
  method: 'GET',
  path: '/api/reports/overview',
  query: OverviewQuerySchema,
  response: OverviewSchema,
  auth: 'authenticated',
  summary: 'Gastos, receitas e encargos mês a mês (padrão: últimos 6 meses).',
});

export const reportsPixCreditCost = defineEndpoint({
  id: 'reports.pixCreditCost',
  method: 'GET',
  path: '/api/reports/pix-credit-cost',
  query: PixCreditCostQuerySchema,
  response: PixCreditCostSchema,
  auth: 'authenticated',
  summary: 'Quanto o Pix no crédito custou (cartão − Pix enviado), no período e por favorecido.',
});
