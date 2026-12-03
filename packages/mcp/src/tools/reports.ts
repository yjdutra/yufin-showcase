import {
  type CategoryAmount,
  type CategoryGroupAmount,
  CentsSchema,
  CivilDateSchema,
  endpoints,
  IdSchema,
  type MonthlyReport,
  MonthSchema,
  OverviewSchema,
  PixCostSourceSchema,
  type PixCreditCost,
  type PixCreditCostQuery,
} from '@yufin/contracts';
import { z } from 'zod';
import { defineTool, type ToolContext } from '../define-tool.ts';
import { sanitizeUntrustedText } from '../untrusted-text.ts';
import {
  CategoryRefOutSchema,
  compactCategoryRef,
  compactMerchantRef,
  compactMerchantRefOrNull,
  MerchantRefOutSchema,
  MonthInput,
  sanitizeName,
  UNTRUSTED_NOTE,
} from './ledger-shared.ts';

const CategoryAmountOutSchema = z.object({
  category: CategoryRefOutSchema,
  cents: CentsSchema.describe('Magnitude em centavos (pode ser negativa se estornos superam).'),
  count: z.int().nonnegative(),
});

const CategoryGroupOutSchema = CategoryAmountOutSchema.extend({
  children: z
    .array(CategoryAmountOutSchema)
    .describe('Filhas do grupo; a soma das filhas + o lançado direto no grupo = cents.'),
});

function amountOut(a: CategoryAmount): z.infer<typeof CategoryAmountOutSchema> {
  return { category: compactCategoryRef(a.category), cents: a.cents, count: a.count };
}

function groupOut(g: CategoryGroupAmount): z.infer<typeof CategoryGroupOutSchema> {
  return { ...amountOut(g), children: g.children.map(amountOut) };
}

const MonthlyOutSchema = z.object({
  month: MonthSchema,
  from: CivilDateSchema,
  to: CivilDateSchema,
  expensesCents: CentsSchema.describe('Gastos do mês (inclui encargos), líquidos de estornos.'),
  incomeCents: CentsSchema.describe('Receitas do mês.'),
  netCents: CentsSchema.describe('Receitas − gastos.'),
  feesCents: CentsSchema.describe('Encargos (juros, IOF, multas), já incluídos nos gastos.'),
  transactionCount: z.int().nonnegative().describe('Lançamentos regular do mês.'),
  expensesByCategory: z.array(CategoryGroupOutSchema).describe('Grupos de gasto, maior primeiro.'),
  incomeByCategory: z.array(CategoryGroupOutSchema).describe('Grupos de receita, maior primeiro.'),
  uncategorized: z
    .object({
      count: z.int().nonnegative(),
      expensesCents: CentsSchema,
      inflowCount: z.int().nonnegative(),
      inflowCents: CentsSchema,
    })
    .describe(
      'Lançamentos sem categoria: as saídas já entram nos gastos; as entradas ficam pendentes (fora das receitas) até serem classificadas.',
    ),
  topMerchants: z
    .array(
      z.object({
        merchant: MerchantRefOutSchema,
        cents: CentsSchema,
        count: z.int().nonnegative(),
      }),
    )
    .describe(`Entidades com mais gasto no mês (até 10). ${UNTRUSTED_NOTE}`),
});

function monthlyOut(r: MonthlyReport): z.infer<typeof MonthlyOutSchema> {
  // Campo a campo (ver pixCostOut): campo novo no contrato não pode vazar para a saída.
  return {
    month: r.month,
    from: r.from,
    to: r.to,
    expensesCents: r.expensesCents,
    incomeCents: r.incomeCents,
    netCents: r.netCents,
    feesCents: r.feesCents,
    transactionCount: r.transactionCount,
    uncategorized: {
      count: r.uncategorized.count,
      expensesCents: r.uncategorized.expensesCents,
      inflowCount: r.uncategorized.inflowCount,
      inflowCents: r.uncategorized.inflowCents,
    },
    expensesByCategory: r.expensesByCategory.map(groupOut),
    incomeByCategory: r.incomeByCategory.map(groupOut),
    topMerchants: r.topMerchants.map((t) => ({
      merchant: compactMerchantRef(t.merchant),
      cents: t.cents,
      count: t.count,
    })),
  };
}

const PixTotalsShape = {
  principalCents: CentsSchema.describe('Σ dos Pix enviados (o que chegou ao favorecido).'),
  chargedCents: CentsSchema.describe('Σ das linhas "Pix no Crédito" do cartão casadas.'),
  costCents: CentsSchema.describe('chargedCents − principalCents: quanto o Pix no crédito custou.'),
  costRateBps: z
    .int()
    .nullable()
    .describe('Custo em pontos-base sobre o principal (1% = 100); null sem principal.'),
};

const PayeeOutShape = {
  source: PixCostSourceSchema.describe(
    'pix_credit = Pix no crédito; limit_conversion = limite convertido em saldo ("Crédito em conta").',
  ),
  merchant: MerchantRefOutSchema.nullable(),
  payee: z.string().describe(`Favorecido como veio do extrato. ${UNTRUSTED_NOTE}`),
};

const PixPayeeOutSchema = z.object({
  ...PayeeOutShape,
  count: z.int().nonnegative(),
  ...PixTotalsShape,
});

const PixItemOutSchema = z.object({
  pixTransactionId: IdSchema.describe(
    'O "Transferência enviada pelo Pix" da conta (ou o "Crédito em conta", no limite convertido).',
  ),
  date: CivilDateSchema,
  ...PayeeOutShape,
  ...PixTotalsShape,
  installmentCount: z.int().positive().describe('1 = à vista.'),
  cardTransactionIds: z.array(IdSchema),
  complete: z.boolean().describe('false quando faltam parcelas (faturas futuras não importadas).'),
  firstCardDate: CivilDateSchema.describe('Data da 1ª linha no cartão.'),
});

const PixCostOutSchema = z.object({
  from: CivilDateSchema,
  to: CivilDateSchema,
  ...PixTotalsShape,
  count: z.int().nonnegative().describe('Pix enviados com crédito no período.'),
  byPayee: z.array(PixPayeeOutSchema).describe('Por favorecido, do maior custo para o menor.'),
  items: z
    .array(PixItemOutSchema)
    .nullable()
    .describe('Cada Pix (só com detail:true; null caso contrário).'),
  unmatched: z
    .object({
      pixTransactionIds: z.array(IdSchema),
      cardTransactionIds: z.array(IdSchema),
    })
    .describe('O que não casou no período: Pix sem linha no cartão e vice-versa.'),
  assumptions: z
    .array(z.string())
    .describe('Premissas do cálculo (texto fixo do servidor), para explicar o número ao Yuri.'),
  warnings: z.array(
    z.object({
      code: z.string(),
      message: z.string().describe(`Pode citar texto do extrato. ${UNTRUSTED_NOTE}`),
    }),
  ),
});

type PixTotalsOut = Pick<
  PixCreditCost,
  'principalCents' | 'chargedCents' | 'costCents' | 'costRateBps'
>;

// Mapeamento campo a campo (nunca `...objeto` da API): o outputSchema vira JSON Schema com
// `additionalProperties: false`, e um campo novo no contrato quebraria a validação no cliente.
function pixTotals(t: PixTotalsOut): PixTotalsOut {
  return {
    principalCents: t.principalCents,
    chargedCents: t.chargedCents,
    costCents: t.costCents,
    costRateBps: t.costRateBps,
  };
}

function pixCostOut(res: PixCreditCost, detail: boolean): z.infer<typeof PixCostOutSchema> {
  return {
    from: res.from,
    to: res.to,
    ...pixTotals(res),
    count: res.count,
    byPayee: res.byPayee.map((p) => ({
      source: p.source,
      merchant: compactMerchantRefOrNull(p.merchant),
      payee: sanitizeName(p.payee),
      count: p.count,
      ...pixTotals(p),
    })),
    items: detail
      ? res.items.map((i) => ({
          pixTransactionId: i.pixTransactionId,
          date: i.date,
          source: i.source,
          merchant: compactMerchantRefOrNull(i.merchant),
          payee: sanitizeName(i.payee),
          ...pixTotals(i),
          installmentCount: i.installmentCount,
          cardTransactionIds: i.cardTransactionIds,
          complete: i.complete,
          firstCardDate: i.firstCardDate,
        }))
      : null,
    unmatched: {
      pixTransactionIds: res.unmatched.pixTransactionIds,
      cardTransactionIds: res.unmatched.cardTransactionIds,
    },
    assumptions: res.assumptions,
    warnings: res.warnings.map((w) => ({
      code: w.code,
      message: sanitizeUntrustedText(w.message),
    })),
  };
}

export function registerReportTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'get_monthly_summary',
    {
      title: 'Resumo do mês',
      description:
        'Use para dizer ao Yuri como foi um mês, ou para conferir o resultado depois de ' +
        'organizar: gastos (com encargos, sem transferências nem pagamento de fatura), ' +
        'receitas, saldo, encargos, gastos e receitas por grupo de categoria (com filhas), o que ' +
        'está sem categoria e as 10 entidades com mais gasto. Competência = data do lançamento. ' +
        'Para o mês corrente, pegue a data em get_status. Não altera nada.',
      inputSchema: z.object({ month: MonthInput }),
      outputSchema: MonthlyOutSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ month }, api) =>
      monthlyOut(await api.call(endpoints.reportsMonthly, { query: { month } })),
  );

  defineTool(
    ctx,
    'get_overview',
    {
      title: 'Evolução mês a mês',
      description:
        'Use para tendências: gastos, receitas, saldo, encargos, quantidade de lançamentos e ' +
        'quantos estão sem categoria, mês a mês (do mais antigo ao mais recente; mês sem ' +
        'lançamento vem zerado). Não altera nada.',
      inputSchema: z.object({
        months: z.int().min(1).max(24).default(6).describe('Quantos meses (1–24, padrão 6).'),
        until: MonthInput.optional().describe(
          'Último mês (AAAA-MM); padrão: o mês corrente em America/Sao_Paulo.',
        ),
      }),
      outputSchema: OverviewSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ months, until }, api) =>
      api.call(endpoints.reportsOverview, { query: { months, ...(until ? { until } : {}) } }),
  );

  defineTool(
    ctx,
    'get_pix_credit_cost',
    {
      title: 'Custo do Pix no crédito',
      description:
        'Use quando o Yuri quiser saber quanto o Pix no crédito custou: casa cada Pix enviado na ' +
        'conta (principal) com as linhas "Pix no Crédito" do cartão que o financiaram (à vista ' +
        'ou parcelas) e devolve principal, cobrado, custo e taxa (pontos-base), no total e por ' +
        'favorecido, mais o que não casou. Inclui o limite convertido em saldo ' +
        '(source:limit_conversion). Informe month OU from+to. O Pix enviado define a ' +
        'competência; parcelas podem estar em faturas posteriores (complete:false se faltarem). ' +
        'Não altera nada.',
      inputSchema: z.object({
        month: MonthInput.optional().describe('Mês (AAAA-MM). Use isto ou from+to.'),
        from: CivilDateSchema.optional().describe('Data inicial (YYYY-MM-DD), junto com to.'),
        to: CivilDateSchema.optional().describe('Data final (YYYY-MM-DD), junto com from.'),
        detail: z
          .boolean()
          .default(false)
          .describe('true inclui cada Pix (items); false traz só totais e por favorecido.'),
      }),
      outputSchema: PixCostOutSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ month, from, to, detail }, api) => {
      const query: PixCreditCostQuery = {};
      if (month) query.month = month;
      if (from) query.from = from;
      if (to) query.to = to;
      return pixCostOut(await api.call(endpoints.reportsPixCreditCost, { query }), detail);
    },
  );
}
