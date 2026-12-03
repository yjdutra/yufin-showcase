import {
  CentsSchema,
  CivilDateSchema,
  endpoints,
  IdSchema,
  InstantSchema,
  MonthSchema,
  PLAN_LIMITS,
  type Plan,
  type PlanHistoryMonth,
  type PlanHistoryQuery,
  PlanPhaseStatusSchema,
  type UpdatePlanBody,
} from '@yufin/contracts';
import { z } from 'zod';
import { defineTool, type ToolContext } from '../define-tool.ts';
import { sanitizeMultilineText, sanitizeUntrustedText } from '../untrusted-text.ts';
import { MonthInput, OperationIdOut } from './ledger-shared.ts';

/** O plano é texto do próprio Claude/Yuri (não de extrato), mas sai saneado do mesmo jeito. */
const PlanOutSchema = z.object({
  id: IdSchema,
  title: z.string(),
  summary: z.string().describe('Resumo em uma ou duas frases (texto puro; pode ter \\n).'),
  startedOn: CivilDateSchema.describe('Data civil em que o plano começou.'),
  rules: z.array(z.string()).describe('Regras na ordem de exibição.'),
  phases: z
    .array(
      z.object({
        title: z.string(),
        description: z.string(),
        status: PlanPhaseStatusSchema.describe('done = concluída; current = em andamento; next.'),
      }),
    )
    .describe('Fases na ordem; no máximo uma current.'),
  notes: z.string().nullable().describe('Notas livres (texto puro; pode ter \\n).'),
  updatedAt: InstantSchema.describe('Última alteração ("atualizado em dd/mm" na web).'),
});
type PlanOut = z.infer<typeof PlanOutSchema>;

// Campo a campo (nunca `...objeto` da API): o outputSchema publica `additionalProperties: false`.
function planOut(p: Plan): PlanOut {
  return {
    id: p.id,
    title: sanitizeUntrustedText(p.title, PLAN_LIMITS.titleMax),
    summary: sanitizeMultilineText(p.summary, PLAN_LIMITS.summaryMax),
    startedOn: p.startedOn,
    rules: p.rules.map((r) => sanitizeUntrustedText(r, PLAN_LIMITS.ruleMax)),
    phases: p.phases.map((ph) => ({
      title: sanitizeUntrustedText(ph.title, PLAN_LIMITS.phaseTitleMax),
      description: sanitizeMultilineText(ph.description, PLAN_LIMITS.phaseDescriptionMax),
      status: ph.status,
    })),
    notes: p.notes === null ? null : sanitizeMultilineText(p.notes, PLAN_LIMITS.notesMax),
    updatedAt: p.updatedAt,
  };
}

const HistoryMonthOutSchema = z.object({
  month: MonthSchema,
  closed: z.boolean().describe('true = o mês já terminou.'),
  expensesCents: CentsSchema.describe('Gastos do mês (só regular, líquidos de estornos).'),
  incomeCents: CentsSchema.describe('Receitas do mês.'),
  netCents: CentsSchema.describe('Receitas − gastos (a sobra).'),
  savedCents: CentsSchema.describe(
    'Guardado na Caixinha no mês (aplicações − resgates); negativo = tirou da reserva.',
  ),
  pixCreditCostCents: CentsSchema.describe('Quanto o Pix no crédito custou no mês.'),
  budgets: z
    .object({
      total: z.int().nonnegative(),
      achieved: z.int().nonnegative(),
      over: z.int().nonnegative(),
    })
    .describe(
      'Metas do mês. Fechado: achieved + over = total. Corrente: achieved = 0 e over = as já ' +
        'estouradas. Futuro: só total.',
    ),
});

function historyMonthOut(m: PlanHistoryMonth): z.infer<typeof HistoryMonthOutSchema> {
  return {
    month: m.month,
    closed: m.closed,
    expensesCents: m.expensesCents,
    incomeCents: m.incomeCents,
    netCents: m.netCents,
    savedCents: m.savedCents,
    pixCreditCostCents: m.pixCreditCostCents,
    budgets: { total: m.budgets.total, achieved: m.budgets.achieved, over: m.budgets.over },
  };
}

export function registerPlanTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'get_plan',
    {
      title: 'Ver o plano financeiro',
      description:
        'Use para ler o plano financeiro do Yuri (título, resumo, regras, fases com a atual e ' +
        'notas) antes de revisá-lo ou alterá-lo: update_plan substitui o plano inteiro, então ' +
        'parta sempre do que esta tool devolve. plan é null enquanto nenhum plano foi gravado. ' +
        'Versões anteriores: list_operations com action "plan.". Não altera nada.',
      inputSchema: z.object({}),
      outputSchema: z.object({ plan: PlanOutSchema.nullable() }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (_args, api) => {
      const res = await api.call(endpoints.planGet, {});
      return { plan: res.plan === null ? null : planOut(res.plan) };
    },
  );

  defineTool(
    ctx,
    'update_plan',
    {
      title: 'Atualizar o plano financeiro',
      description:
        'Use para refletir no YuFin o que o Yuri decidiu numa conversa ("mudei o plano: …", ' +
        'nova regra, fase concluída). SUBSTITUI O PLANO INTEIRO: chame get_plan antes, copie ' +
        'todos os campos e altere só o que foi pedido (regra ou fase omitida é apagada). Texto ' +
        `puro, sem markdown nem HTML; até ${PLAN_LIMITS.rulesMax} regras de até ` +
        `${PLAN_LIMITS.ruleMax} caracteres e ${PLAN_LIMITS.phasesMax} fases, no máximo uma ` +
        'current. Tetos mensais não ficam aqui (set_budget), nem a meta da Caixinha ' +
        '(set_savings_goal). dryRun:true mostra como ficaria sem gravar. Devolve o plano, ' +
        'created (não havia plano) e o operationId (desfaça com undo_operation).',
      inputSchema: z.object({
        title: z
          .string()
          .trim()
          .min(1)
          .max(PLAN_LIMITS.titleMax)
          .describe(`Título curto (1–${PLAN_LIMITS.titleMax} caracteres).`),
        summary: z
          .string()
          .trim()
          .max(PLAN_LIMITS.summaryMax)
          .describe('Resumo em uma ou duas frases; "" se não houver.'),
        startedOn: CivilDateSchema.describe('Data civil (YYYY-MM-DD) em que o plano começou.'),
        rules: z
          .array(z.string().trim().min(1).max(PLAN_LIMITS.ruleMax))
          .max(PLAN_LIMITS.rulesMax)
          .describe(
            'TODAS as regras, na ordem de exibição (ex.: "Aluguel sai do débito"); [] apaga todas.',
          ),
        phases: z
          .array(
            z.object({
              title: z
                .string()
                .trim()
                .min(1)
                .max(PLAN_LIMITS.phaseTitleMax)
                .describe('Nome da fase (ex.: "Fase 1: estancar").'),
              description: z
                .string()
                .trim()
                .max(PLAN_LIMITS.phaseDescriptionMax)
                .describe('O que a fase faz; "" se não houver.'),
              status: PlanPhaseStatusSchema.describe(
                'done = concluída; current = em andamento (no máximo uma); next = a seguir.',
              ),
            }),
          )
          .max(PLAN_LIMITS.phasesMax)
          .describe('TODAS as fases, na ordem; [] apaga todas.'),
        notes: z
          .string()
          .trim()
          .max(PLAN_LIMITS.notesMax)
          .nullable()
          .describe('Notas livres (texto puro); null = sem notas.'),
        dryRun: z
          .boolean()
          .default(false)
          .describe('true mostra o plano como ficaria, sem gravar (operationId null).'),
      }),
      outputSchema: z.object({
        dryRun: z.boolean(),
        created: z.boolean().describe('true quando não havia plano (criação).'),
        plan: PlanOutSchema,
        operationId: OperationIdOut.nullable().describe(
          'Desfaz a alteração com undo_operation; null em dryRun.',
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
      const body: UpdatePlanBody = {
        title: args.title,
        summary: args.summary,
        startedOn: args.startedOn,
        rules: args.rules,
        phases: args.phases.map((p) => ({
          title: p.title,
          description: p.description,
          status: p.status,
        })),
        notes: args.notes,
        dryRun: args.dryRun,
      };
      const res = await api.call(endpoints.planUpdate, { body });
      return {
        dryRun: res.dryRun,
        created: res.created,
        plan: planOut(res.plan),
        operationId: res.operationId,
      };
    },
  );

  defineTool(
    ctx,
    'get_plan_history',
    {
      title: 'Histórico do plano mês a mês',
      description:
        'Use na revisão do plano para mostrar a evolução: por mês, gastos, receitas, sobra, ' +
        'quanto foi guardado na Caixinha, custo do Pix no crédito e quantas metas foram ' +
        'atingidas ou estouradas (do mais antigo ao mais recente; mês sem lançamento vem ' +
        'zerado). As metas de cada mês são as que valiam nele segundo os tetos cadastrados hoje ' +
        '(teto apagado some também do passado). Não altera nada.',
      inputSchema: z.object({
        months: z.int().min(1).max(24).default(6).describe('Quantos meses (1–24, padrão 6).'),
        until: MonthInput.optional().describe(
          'Último mês (AAAA-MM); padrão: o mês corrente em America/Sao_Paulo.',
        ),
      }),
      outputSchema: z.object({ months: z.array(HistoryMonthOutSchema) }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async ({ months, until }, api) => {
      const query: PlanHistoryQuery = { months };
      if (until) query.until = until;
      const res = await api.call(endpoints.planHistory, { query });
      return { months: res.months.map(historyMonthOut) };
    },
  );
}
