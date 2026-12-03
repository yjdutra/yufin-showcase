import {
  BUDGET_MAX_CENTS,
  type Budget,
  type BudgetStatusItem,
  BudgetStatusKindSchema,
  type BudgetTarget,
  BudgetTargetTypeSchema,
  CentsSchema,
  CivilDateSchema,
  type DeleteBudgetQuery,
  endpoints,
  IdSchema,
  InstantSchema,
  type ListBudgetsQuery,
  MonthSchema,
  type SetBudgetBody,
  type UncappedSpending,
} from '@yufin/contracts';
import { z } from 'zod';
import { defineTool, type ToolContext, ToolInputError } from '../define-tool.ts';
import { sanitizeUntrustedText } from '../untrusted-text.ts';
import {
  IdInput,
  MonthInput,
  OperationIdOut,
  reaisToCents,
  sanitizeName,
  sanitizeNotes,
  UNTRUSTED_NOTE,
} from './ledger-shared.ts';

const REASON_MAX_CHARS = 300;

const BudgetTargetOutSchema = z
  .object({
    type: BudgetTargetTypeSchema.describe('category (categoria) ou merchant (entidade).'),
    id: IdSchema.describe('Id da categoria ou da entidade.'),
    label: z
      .string()
      .describe(`Nome da categoria ou apelido da entidade. Na entidade: ${UNTRUSTED_NOTE}`),
    parentLabel: z
      .string()
      .nullable()
      .describe('Grupo da categoria de 2º nível; null em grupo e em entidade.'),
    deleted: z.boolean().describe('O alvo foi apagado ou fundido depois de a meta ser criada.'),
  })
  .describe('Alvo da meta (sem cor/ícone).');
type BudgetTargetOut = z.infer<typeof BudgetTargetOutSchema>;

// Campo a campo (nunca `...objeto` da API): o outputSchema publica `additionalProperties: false`.
function targetOut(t: BudgetTarget): BudgetTargetOut {
  return {
    type: t.type,
    id: t.id,
    label: sanitizeName(t.label),
    parentLabel: t.parentLabel === null ? null : sanitizeName(t.parentLabel),
    deleted: t.deleted,
  };
}

const BudgetOutSchema = z.object({
  id: IdSchema.describe('Id da meta (use em delete_budget).'),
  target: BudgetTargetOutSchema,
  amountCents: CentsSchema.describe('Teto mensal em centavos.'),
  fromMonth: MonthSchema.describe('Primeiro mês em que vale (AAAA-MM).'),
  toMonth: MonthSchema.nullable().describe('Último mês em que vale; null = sem fim.'),
  notes: z.string().nullable(),
  updatedAt: InstantSchema,
});
type BudgetOut = z.infer<typeof BudgetOutSchema>;

function budgetOut(b: Budget): BudgetOut {
  return {
    id: b.id,
    target: targetOut(b.target),
    amountCents: b.amountCents,
    fromMonth: b.fromMonth,
    toMonth: b.toMonth,
    notes: sanitizeNotes(b.notes),
    updatedAt: b.updatedAt,
  };
}

const StatusItemOutSchema = z.object({
  budgetId: IdSchema,
  target: BudgetTargetOutSchema,
  limitCents: CentsSchema.describe('Teto do mês em centavos.'),
  spentCents: CentsSchema.describe(
    'Gasto no mês em centavos (magnitude; estorno abate, pode ficar negativo). ' +
      '= committedCents + newSpentCents.',
  ),
  committedCents: CentsSchema.describe(
    'Parte do gasto que é de parcelas antigas (parcela k/N com k ≥ 2: compras de meses ' +
      'anteriores, dívida já comprometida), em centavos. A 1ª parcela conta como compra nova.',
  ),
  newSpentCents: CentsSchema.describe(
    'Compras novas do mês em centavos (spentCents − committedCents; estorno pode deixar negativo).',
  ),
  expectedCents: CentsSchema.describe(
    'Ritmo esperado até hoje: teto × dia ÷ dias do mês (mês fechado = teto; futuro = 0).',
  ),
  remainingCents: CentsSchema.describe(
    'Quanto ainda pode gastar no mês, em centavos: teto − gasto (negativo = estourou; o valor ' +
      'absoluto é quanto passou do teto).',
  ),
  usedRatio: z.number().describe('Fração usada do teto (1 = 100%).'),
  daysLeft: z
    .int()
    .nonnegative()
    .describe(
      'Dias que faltam no mês contando hoje (mês corrente; fechado: 0; futuro: dias do mês).',
    ),
  perDayCents: CentsSchema.nullable().describe(
    'Quanto dá por dia até o fim do mês, em centavos: ⌊remainingCents ÷ daysLeft⌋. null fora ' +
      'do mês corrente ou sem disponível (no teto ou estourado).',
  ),
  status: BudgetStatusKindSchema.describe(
    'ok; attention (≥ 80% ou acima do ritmo); over (estourou); achieved (mês fechado dentro ' +
      'do teto); upcoming (mês futuro).',
  ),
  reason: z.string().describe('Explicação em português, pronta para repassar ao Yuri.'),
});

function statusItemOut(i: BudgetStatusItem): z.infer<typeof StatusItemOutSchema> {
  return {
    budgetId: i.budgetId,
    target: targetOut(i.target),
    limitCents: i.limitCents,
    spentCents: i.spentCents,
    committedCents: i.committedCents,
    newSpentCents: i.newSpentCents,
    expectedCents: i.expectedCents,
    remainingCents: i.remainingCents,
    usedRatio: i.usedRatio,
    daysLeft: i.daysLeft,
    perDayCents: i.perDayCents,
    status: i.status,
    reason: sanitizeUntrustedText(i.reason, REASON_MAX_CHARS),
  };
}

const UncappedOutSchema = z.object({
  category: z
    .object({
      id: IdSchema.describe('Id da categoria (use em set_budget para criar um teto).'),
      label: z.string().describe('Nome da categoria.'),
      parentLabel: z
        .string()
        .nullable()
        .describe('Grupo da categoria de 2º nível; null quando é o próprio grupo.'),
    })
    .describe('Categoria de despesa sem teto próprio nem do grupo (sem cor/ícone).'),
  cents: CentsSchema.describe('Gasto líquido do mês nessa categoria, em centavos (> 0).'),
  count: z.int().nonnegative().describe('Quantidade de lançamentos.'),
});

function uncappedOut(u: UncappedSpending): z.infer<typeof UncappedOutSchema> {
  return {
    category: {
      id: u.category.id,
      label: sanitizeName(u.category.label),
      parentLabel: u.category.parentLabel === null ? null : sanitizeName(u.category.parentLabel),
    },
    cents: u.cents,
    count: u.count,
  };
}

const AMOUNT_MAX_REAIS = BUDGET_MAX_CENTS / 100;

export function registerBudgetTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'list_budgets',
    {
      title: 'Listar metas mensais',
      description:
        'Use para ver os tetos de gasto mensais por categoria ou por entidade e pegar o id de ' +
        'cada meta. Com month, só as metas em vigor naquele mês (uma por alvo, já resolvida); ' +
        'sem month, todas as linhas vivas (histórico de tetos, com fromMonth/toMonth). Para ' +
        'gasto × teto, use get_budget_status. Não altera nada.',
      inputSchema: z.object({
        month: MonthInput.optional().describe(
          'Mês (AAAA-MM): só as metas em vigor nele. Omita para ver todas as linhas.',
        ),
        targetType: BudgetTargetTypeSchema.optional().describe(
          'category = só metas de categoria; merchant = só de entidade.',
        ),
      }),
      outputSchema: z.object({ items: z.array(BudgetOutSchema) }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ month, targetType }, api) => {
      const query: ListBudgetsQuery = {};
      if (month) query.month = month;
      if (targetType) query.targetType = targetType;
      const res = await api.call(endpoints.budgetsList, { query });
      return { items: res.items.map(budgetOut) };
    },
  );

  defineTool(
    ctx,
    'set_budget',
    {
      title: 'Definir meta mensal (teto)',
      description:
        'Use quando o Yuri pedir um teto mensal: "lazer 400 a partir de novembro", "Padaria ' +
        'Exemplo no máximo 150", "só em dezembro mercado 900". Informe UM alvo: categoryId (categoria ' +
        'de gasto, de list_categories; um grupo soma as filhas) OU merchantId (entidade, de ' +
        'list_merchants com search). Valor em REAIS. "A partir de" (padrão): a meta anterior do ' +
        'alvo é encerrada no mês antes de fromMonth e as que começavam depois são substituídas, ' +
        'exceto as exceções de um mês, que ficam; ' +
        'onlyThisMonth:true cria uma exceção só para fromMonth. Teto de entidade e da categoria ' +
        'dela são independentes. dryRun:true mostra o efeito sem gravar. Devolve a meta, as ' +
        'linhas encerradas (closed) e substituídas (replaced) e o operationId (desfaça com ' +
        'undo_operation).',
      inputSchema: z.object({
        categoryId: IdInput('da categoria de gasto (use isto OU merchantId)').optional(),
        merchantId: IdInput('da entidade (use isto OU categoryId)').optional(),
        amountReais: z
          .number()
          .min(0)
          .max(AMOUNT_MAX_REAIS)
          .describe(
            'Teto mensal em REAIS (ex.: 350 para R$ 350,00; 285.5 para R$ 285,50), no máximo 2 ' +
              'casas decimais; convertido para centavos.',
          ),
        fromMonth: MonthInput.optional().describe(
          'Mês de início (AAAA-MM); padrão: o mês corrente em America/Sao_Paulo.',
        ),
        onlyThisMonth: z
          .boolean()
          .default(false)
          .describe('true = vale só em fromMonth (exceção de um mês; tem precedência).'),
        notes: z
          .string()
          .trim()
          .max(500)
          .nullable()
          .default(null)
          .describe('Nota curta (até 500 caracteres), ex.: "combinado na revisão de outubro".'),
        dryRun: z
          .boolean()
          .default(false)
          .describe('true mostra o efeito (closed/replaced) sem gravar; operationId null.'),
      }),
      outputSchema: z.object({
        dryRun: z.boolean(),
        budget: BudgetOutSchema,
        closed: z
          .array(BudgetOutSchema)
          .describe('Metas anteriores do alvo encerradas no mês antes de fromMonth.'),
        replaced: z
          .array(BudgetOutSchema)
          .describe(
            'Metas do alvo substituídas (começavam em fromMonth ou depois; exceções de um mês ficam).',
          ),
        operationId: OperationIdOut.nullable().describe(
          'Desfaz tudo (nova meta + encerramentos) com undo_operation; null em dryRun.',
        ),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args, api) => {
      const target = budgetTarget(args.categoryId, args.merchantId);
      const body: SetBudgetBody = {
        target,
        amountCents: reaisToCents(args.amountReais, 'amountReais'),
        onlyThisMonth: args.onlyThisMonth,
        notes: args.notes,
        dryRun: args.dryRun,
      };
      if (args.fromMonth) body.fromMonth = args.fromMonth;
      const res = await api.call(endpoints.budgetsSet, { body });
      return {
        dryRun: res.dryRun,
        budget: budgetOut(res.budget),
        closed: res.closed.map(budgetOut),
        replaced: res.replaced.map(budgetOut),
        operationId: res.operationId,
      };
    },
  );

  defineTool(
    ctx,
    'delete_budget',
    {
      title: 'Apagar ou encerrar meta mensal',
      description:
        'Use quando o Yuri quiser tirar um teto. Sem fromMonth, apaga a meta (some também dos ' +
        'meses passados). Com fromMonth ("a partir de janeiro não tem mais teto"), encerra a ' +
        'meta no mês anterior e preserva o histórico; se fromMonth for o início da meta ou antes, ' +
        'apaga. Pegue o budgetId em list_budgets. Devolve a meta, deleted (true = apagada; false ' +
        '= encerrada) e o operationId (desfaça com undo_operation).',
      inputSchema: z.object({
        budgetId: IdInput('da meta (de list_budgets)'),
        fromMonth: MonthInput.optional().describe(
          'Primeiro mês SEM a meta (AAAA-MM); omita para apagar a meta inteira.',
        ),
      }),
      outputSchema: z.object({
        budget: BudgetOutSchema,
        deleted: z.boolean().describe('true = apagada; false = encerrada (toMonth preenchido).'),
        operationId: OperationIdOut,
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ budgetId, fromMonth }, api) => {
      const query: DeleteBudgetQuery = {};
      if (fromMonth) query.fromMonth = fromMonth;
      const res = await api.call(endpoints.budgetsDelete, { params: { id: budgetId }, query });
      return {
        budget: budgetOut(res.budget),
        deleted: res.deleted,
        operationId: res.operationId,
      };
    },
  );

  defineTool(
    ctx,
    'get_budget_status',
    {
      title: 'Andamento das metas do mês',
      description:
        'Use para responder "quanto ainda posso gastar em X" e para dizer como estão as metas. ' +
        'Por meta: teto (limitCents), já foi (spentCents = parcelas antigas committedCents + ' +
        'compras novas newSpentCents), pode gastar (remainingCents; negativo = estourou), por dia ' +
        'até o fim do mês (perDayCents, null fora do mês corrente ou sem disponível), ritmo ' +
        'esperado e status (ok, attention, over; em mês fechado achieved ou over; upcoming em mês ' +
        'futuro), com reason em português. Ordem: estouradas, em atenção, depois por % usado. ' +
        'No mês: freeTotalCents (livre nos limites: soma dos disponíveis positivos dos tetos de ' +
        'categoria), uncapped (gasto por categoria sem teto, decrescente) e uncategorizedCents ' +
        '(gasto sem categoria). Use também depois de importar extratos (mês dos dados) e na ' +
        'revisão do plano. Valores em centavos. Não altera nada.',
      inputSchema: z.object({
        month: MonthInput.optional().describe(
          'Mês (AAAA-MM); padrão: o mês corrente em America/Sao_Paulo.',
        ),
      }),
      outputSchema: z.object({
        month: MonthSchema,
        today: CivilDateSchema.describe('Hoje em America/Sao_Paulo.'),
        dayOfMonth: z
          .int()
          .nonnegative()
          .describe('Dia usado no ritmo (corrente: hoje; fechado: último dia; futuro: 0).'),
        daysInMonth: z.int().positive(),
        counts: z.object({
          total: z.int().nonnegative(),
          ok: z.int().nonnegative(),
          attention: z.int().nonnegative(),
          over: z.int().nonnegative(),
          achieved: z.int().nonnegative(),
          upcoming: z.int().nonnegative(),
        }),
        items: z.array(StatusItemOutSchema),
        freeTotalCents: CentsSchema.describe(
          'Livre nos limites, em centavos: soma dos disponíveis positivos dos tetos de ' +
            'categoria (tetos de entidade não entram, para não contar o gasto duas vezes; teto ' +
            'no grupo e na filha conta só o grupo). Nunca negativo.',
        ),
        uncapped: z
          .array(UncappedOutSchema)
          .describe('Gasto do mês por categoria de despesa sem teto, em ordem decrescente.'),
        uncategorizedCents: CentsSchema.describe(
          'Gasto do mês sem categoria, em centavos (fora de uncapped).',
        ),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ month }, api) => {
      const res = await api.call(endpoints.budgetsStatus, { query: month ? { month } : {} });
      return {
        month: res.month,
        today: res.today,
        dayOfMonth: res.dayOfMonth,
        daysInMonth: res.daysInMonth,
        counts: {
          total: res.counts.total,
          ok: res.counts.ok,
          attention: res.counts.attention,
          over: res.counts.over,
          achieved: res.counts.achieved,
          upcoming: res.counts.upcoming,
        },
        items: res.items.map(statusItemOut),
        freeTotalCents: res.freeTotalCents,
        uncapped: res.uncapped.map(uncappedOut),
        uncategorizedCents: res.uncategorizedCents,
      };
    },
  );
}

function budgetTarget(
  categoryId: string | undefined,
  merchantId: string | undefined,
): SetBudgetBody['target'] {
  if (categoryId && !merchantId) return { type: 'category', categoryId };
  if (merchantId && !categoryId) return { type: 'merchant', merchantId };
  throw new ToolInputError(
    'BUDGET_TARGET_REQUIRED',
    'Informe exatamente um alvo: categoryId ou merchantId.',
    'Categoria: id de list_categories (assignable, de gasto). Entidade: id de list_merchants ' +
      '(search pelo nome).',
  );
}
