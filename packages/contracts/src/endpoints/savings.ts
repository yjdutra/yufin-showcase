import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { CentsSchema, CivilDateSchema, IdSchema } from '../primitives.ts';
import { AccountSchema } from './accounts.ts';
import { BalanceSourceSchema, InstantSchema } from './ledger-shared.ts';
import { MonthSchema } from './reports.ts';

/**
 * Meta de guardar (Etapa 04, ADR 0016): a Caixinha do Nubank, conta do tipo `savings`.
 *
 * Saldo da Caixinha = snapshot vigente (`accounts.setBalance`, informado pelo Yuri, ou `pluggy`, da
 * sincronização) + líquido das aplicações − resgates (linhas `reserve` da conta corrente) **depois**
 * da data do snapshot. Vigente = data mais recente; na mesma data, `pluggy` > `ofx_ledgerbal` >
 * `manual`. O rendimento entra a cada snapshot novo. Sem snapshot, o saldo é só a soma dos fluxos.
 */

export const SAVINGS_MILESTONES_MAX = 12;

export const SavingsMilestoneSchema = z.object({
  cents: CentsSchema,
  /** O que muda ao chegar lá (ex.: "Aluguel sai do Pix no crédito"); texto puro. */
  label: z.string(),
});
export type SavingsMilestone = z.infer<typeof SavingsMilestoneSchema>;

export const SavingsGoalSchema = z.object({
  id: IdSchema,
  name: z.string(),
  /** Conta `savings` acompanhada. */
  accountId: IdSchema,
  targetCents: CentsSchema,
  /** Prazo desejado (opcional). */
  targetDate: CivilDateSchema.nullable(),
  /** Marcos em ordem crescente de valor. */
  milestones: z.array(SavingsMilestoneSchema),
  createdAt: InstantSchema,
  updatedAt: InstantSchema,
});
export type SavingsGoal = z.infer<typeof SavingsGoalSchema>;

export const SavingsProgressSchema = z.object({
  /** Saldo estimado hoje (snapshot + fluxos depois dele). */
  balanceCents: CentsSchema,
  /** Saldo ÷ meta (1 = 100%; pode passar de 1). */
  ratio: z.number(),
  /** Saldo ≥ meta. */
  reached: z.boolean(),
  /** max(0, meta − saldo). */
  missingCents: CentsSchema,
  /** Marcos já alcançados, em ordem crescente. */
  reachedMilestones: z.array(SavingsMilestoneSchema),
  /** Próximo marco (ou a própria meta, se os marcos acabaram); `null` quando a meta foi atingida. */
  next: SavingsMilestoneSchema.extend({
    /** Quanto falta para ele. */
    remainingCents: CentsSchema,
    /**
     * Mês previsto para alcançá-lo nesse ritmo (mês corrente + ⌈falta ÷ média⌉); `null` sem
     * previsão (média ≤ 0 ou mais de 600 meses).
     */
    etaMonth: MonthSchema.nullable(),
  }).nullable(),
  /** Média mensal guardada nos últimos 3 meses fechados (aplicações − resgates). */
  monthlyAverageCents: CentsSchema,
  /** Mês previsto para atingir a meta nesse ritmo; `null` sem previsão (média ≤ 0). */
  etaMonth: MonthSchema.nullable(),
  /** Último snapshot de saldo; `null` se o Yuri ainda não informou. */
  snapshot: z
    .object({
      date: CivilDateSchema,
      cents: CentsSchema,
      source: BalanceSourceSchema,
    })
    .nullable(),
  /** Líquido das aplicações − resgates depois do snapshot (somado ao saldo). */
  flowsSinceSnapshotCents: CentsSchema,
  /** Premissas e contas, em português (para o Claude explicar ao Yuri). */
  explanation: z.array(z.string()),
});
export type SavingsProgress = z.infer<typeof SavingsProgressSchema>;

export const SavingsGoalWithProgressSchema = z.object({
  goal: SavingsGoalSchema,
  /** Nome da conta acompanhada. */
  accountName: z.string(),
  progress: SavingsProgressSchema,
});
export type SavingsGoalWithProgress = z.infer<typeof SavingsGoalWithProgressSchema>;

export const SavingsGoalListSchema = z.object({
  /** Data civil de referência (hoje em America/Sao_Paulo). */
  today: CivilDateSchema,
  items: z.array(SavingsGoalWithProgressSchema),
});
export type SavingsGoalList = z.infer<typeof SavingsGoalListSchema>;

const MilestoneInputSchema = z.object({
  cents: CentsSchema.min(1),
  label: z.string().trim().min(1).max(200),
});

/**
 * Cria ou substitui a meta da conta `savings` (uma meta por conta). Sem `accountId`, usa a única
 * conta `savings` (mais de uma → 422 `SAVINGS_ACCOUNT_AMBIGUOUS`; nenhuma → 422
 * `SAVINGS_ACCOUNT_REQUIRED`). Conta de outro tipo → 422 `SAVINGS_ACCOUNT_REQUIRED`.
 */
export const SetSavingsGoalBodySchema = z.object({
  accountId: IdSchema.optional(),
  name: z.string().trim().min(1).max(80),
  targetCents: CentsSchema.min(1).max(1_000_000_000),
  targetDate: CivilDateSchema.nullable().default(null),
  /** Marcos (ordenados por valor na gravação); valores repetidos → 400. */
  milestones: z
    .array(MilestoneInputSchema)
    .max(SAVINGS_MILESTONES_MAX)
    .default([])
    .refine((ms) => new Set(ms.map((m) => m.cents)).size === ms.length, {
      message: 'Marco com valor repetido.',
    }),
  dryRun: z.boolean().default(false),
});
export type SetSavingsGoalBody = z.input<typeof SetSavingsGoalBodySchema>;

export const SetSavingsGoalResultSchema = z.object({
  dryRun: z.boolean(),
  item: SavingsGoalWithProgressSchema,
  /** `true` quando a meta foi criada (não havia meta para a conta). */
  created: z.boolean(),
  operationId: IdSchema.nullable(),
});
export type SetSavingsGoalResult = z.infer<typeof SetSavingsGoalResultSchema>;

export const SetAccountBalanceParamsSchema = z.object({ id: IdSchema });

/**
 * Snapshot manual de saldo ("minha Caixinha tem R$ X hoje"). Mesma conta e data → substitui o
 * snapshot manual daquele dia. Se já houver snapshot `pluggy` na mesma data, ele continua valendo
 * (o `account.balance.anchor.source` da resposta mostra qual vale). Cartão → 422
 * `BALANCE_ACCOUNT_INVALID`.
 */
export const SetAccountBalanceBodySchema = z.object({
  /** Data civil do saldo (padrão: hoje em America/Sao_Paulo). */
  asOf: CivilDateSchema.optional(),
  cents: CentsSchema,
  dryRun: z.boolean().default(false),
});
export type SetAccountBalanceBody = z.input<typeof SetAccountBalanceBodySchema>;

export const SetAccountBalanceResultSchema = z.object({
  dryRun: z.boolean(),
  account: AccountSchema,
  /** `true` quando substituiu um snapshot manual do mesmo dia. */
  replaced: z.boolean(),
  operationId: IdSchema.nullable(),
});
export type SetAccountBalanceResult = z.infer<typeof SetAccountBalanceResultSchema>;

export const savingsGoalsList = defineEndpoint({
  id: 'savingsGoals.list',
  method: 'GET',
  path: '/api/savings-goals',
  response: SavingsGoalListSchema,
  auth: 'authenticated',
  summary: 'Metas de guardar (Caixinha) com saldo, % da meta, marcos e previsão de chegada.',
});

export const savingsGoalsSet = defineEndpoint({
  id: 'savingsGoals.set',
  method: 'PUT',
  path: '/api/savings-goals',
  body: SetSavingsGoalBodySchema,
  response: SetSavingsGoalResultSchema,
  auth: 'authenticated',
  summary: 'Cria ou substitui a meta da Caixinha (valor, prazo, marcos); dryRun simula.',
});

export const accountsSetBalance = defineEndpoint({
  id: 'accounts.setBalance',
  method: 'POST',
  path: '/api/accounts/:id/balance',
  params: SetAccountBalanceParamsSchema,
  body: SetAccountBalanceBodySchema,
  response: SetAccountBalanceResultSchema,
  auth: 'authenticated',
  summary: 'Informa o saldo de uma conta numa data (snapshot manual, ex.: Caixinha); dryRun.',
});
