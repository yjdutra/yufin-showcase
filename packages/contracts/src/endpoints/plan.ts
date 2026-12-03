import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { CentsSchema, CivilDateSchema, IdSchema } from '../primitives.ts';
import { InstantSchema } from './ledger-shared.ts';
import { MonthSchema } from './reports.ts';

/**
 * Plano financeiro do Yuri (Etapa 04, ADR 0016). Uma linha ativa, editada **inteira** pelo Claude
 * (`plan.update` substitui tudo). Os campos são estruturados e em **texto puro** (não markdown): a
 * web renderiza sem HTML. O histórico de versões sai do `audit_log` (`operations.list` com
 * `action=plan.`).
 */

/** Teto de itens e de tamanho: o plano não é depósito arbitrário de texto. */
export const PLAN_LIMITS = {
  titleMax: 120,
  summaryMax: 2000,
  rulesMax: 20,
  ruleMax: 300,
  phasesMax: 12,
  phaseTitleMax: 120,
  phaseDescriptionMax: 1000,
  notesMax: 4000,
} as const;

/** `done` = concluída; `current` = em andamento (no máximo uma); `next` = a seguir. */
export const PlanPhaseStatusSchema = z.enum(['done', 'current', 'next']);
export type PlanPhaseStatus = z.infer<typeof PlanPhaseStatusSchema>;

export const PlanPhaseSchema = z.object({
  title: z.string(),
  description: z.string(),
  status: PlanPhaseStatusSchema,
});
export type PlanPhase = z.infer<typeof PlanPhaseSchema>;

export const PlanSchema = z.object({
  id: IdSchema,
  title: z.string(),
  /** Resumo em uma ou duas frases (texto puro). */
  summary: z.string(),
  /** Data civil em que o plano começou. */
  startedOn: CivilDateSchema,
  /** Regras do plano, na ordem de exibição (ex.: "Aluguel sai do débito"). */
  rules: z.array(z.string()),
  /** Fases na ordem; no máximo uma `current`. */
  phases: z.array(PlanPhaseSchema),
  notes: z.string().nullable(),
  createdAt: InstantSchema,
  /** Última alteração ("atualizado em dd/mm" na web). */
  updatedAt: InstantSchema,
});
export type Plan = z.infer<typeof PlanSchema>;

/** `plan` nulo enquanto o Claude não gravou nenhum plano. */
export const GetPlanResultSchema = z.object({ plan: PlanSchema.nullable() });
export type GetPlanResult = z.infer<typeof GetPlanResultSchema>;

const PlanPhaseInputSchema = z.object({
  title: z.string().trim().min(1).max(PLAN_LIMITS.phaseTitleMax),
  description: z.string().trim().max(PLAN_LIMITS.phaseDescriptionMax).default(''),
  status: PlanPhaseStatusSchema,
});

/** Substitui o plano inteiro (campo omitido com padrão volta ao padrão). */
export const UpdatePlanBodySchema = z.object({
  title: z.string().trim().min(1).max(PLAN_LIMITS.titleMax),
  summary: z.string().trim().max(PLAN_LIMITS.summaryMax).default(''),
  startedOn: CivilDateSchema,
  rules: z
    .array(z.string().trim().min(1).max(PLAN_LIMITS.ruleMax))
    .max(PLAN_LIMITS.rulesMax)
    .default([]),
  phases: z
    .array(PlanPhaseInputSchema)
    .max(PLAN_LIMITS.phasesMax)
    .default([])
    .refine((ps) => ps.filter((p) => p.status === 'current').length <= 1, {
      message: 'No máximo uma fase em andamento (current).',
    }),
  notes: z.string().trim().max(PLAN_LIMITS.notesMax).nullable().default(null),
  /** Simula: devolve o plano como ficaria, sem gravar (`operationId` nulo). */
  dryRun: z.boolean().default(false),
});
export type UpdatePlanBody = z.input<typeof UpdatePlanBodySchema>;

export const UpdatePlanResultSchema = z.object({
  dryRun: z.boolean(),
  plan: PlanSchema,
  /** `true` quando não havia plano (criação). */
  created: z.boolean(),
  operationId: IdSchema.nullable(),
});
export type UpdatePlanResult = z.infer<typeof UpdatePlanResultSchema>;

export const PlanHistoryQuerySchema = z.object({
  /** Quantidade de meses (padrão 6). */
  months: z.coerce.number().int().min(1).max(24).default(6),
  /** Último mês (padrão: o mês corrente em America/Sao_Paulo). */
  until: MonthSchema.optional(),
});
export type PlanHistoryQuery = z.input<typeof PlanHistoryQuerySchema>;

export const PlanHistoryMonthSchema = z.object({
  month: MonthSchema,
  /** `true` quando o mês já terminou (antes do mês corrente). */
  closed: z.boolean(),
  /** Gastos do mês (só `regular`, líquidos de estornos), como em `reports.monthly`. */
  expensesCents: CentsSchema,
  incomeCents: CentsSchema,
  /** Receitas − gastos (a "sobra"). */
  netCents: CentsSchema,
  /**
   * Líquido guardado na Caixinha no mês: aplicações − resgates (linhas `reserve` da conta
   * corrente). Positivo = guardou; negativo = tirou da reserva.
   */
  savedCents: CentsSchema,
  /** Quanto o Pix no crédito custou no mês (`reports.pixCreditCost`, `costCents`). */
  pixCreditCostCents: CentsSchema,
  /**
   * Metas do mês. Mês fechado: `achieved` + `over` = `total`. Mês corrente: `achieved` = 0 e
   * `over` = as que já estouraram (o resto está em andamento). Mês futuro: tudo 0 menos `total`.
   */
  budgets: z.object({
    total: z.int().nonnegative(),
    achieved: z.int().nonnegative(),
    over: z.int().nonnegative(),
  }),
});
export type PlanHistoryMonth = z.infer<typeof PlanHistoryMonthSchema>;

/** Meses do mais antigo para o mais recente (mês sem lançamento vem zerado). */
export const PlanHistorySchema = z.object({ months: z.array(PlanHistoryMonthSchema) });
export type PlanHistory = z.infer<typeof PlanHistorySchema>;

export const planGet = defineEndpoint({
  id: 'plan.get',
  method: 'GET',
  path: '/api/plan',
  response: GetPlanResultSchema,
  auth: 'authenticated',
  summary: 'O plano financeiro (fases, regras, notas) ou null; texto puro.',
});

export const planUpdate = defineEndpoint({
  id: 'plan.update',
  method: 'PUT',
  path: '/api/plan',
  body: UpdatePlanBodySchema,
  response: UpdatePlanResultSchema,
  auth: 'authenticated',
  summary: 'Substitui o plano inteiro (título, resumo, regras, fases, notas); dryRun simula.',
});

export const planHistory = defineEndpoint({
  id: 'plan.history',
  method: 'GET',
  path: '/api/plan/history',
  query: PlanHistoryQuerySchema,
  response: PlanHistorySchema,
  auth: 'authenticated',
  summary:
    'Mês a mês: gastos, sobra, guardado na Caixinha, custo do Pix no crédito e metas atingidas.',
});
