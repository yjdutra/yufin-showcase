import {
  BalanceSourceSchema,
  CentsSchema,
  CivilDateSchema,
  endpoints,
  IdSchema,
  MonthSchema,
  SAVINGS_MILESTONES_MAX,
  type SavingsGoalWithProgress,
  type SavingsMilestone,
  type SetAccountBalanceBody,
  type SetSavingsGoalBody,
} from '@yufin/contracts';
import { z } from 'zod';
import { defineTool, type ToolContext } from '../define-tool.ts';
import { sanitizeUntrustedText } from '../untrusted-text.ts';
import {
  AccountOutSchema,
  compactAccount,
  IdInput,
  OperationIdOut,
  reaisToCents,
  sanitizeName,
} from './ledger-shared.ts';

const MILESTONE_LABEL_MAX_CHARS = 200;
const EXPLANATION_MAX_CHARS = 400;
const TARGET_MAX_REAIS = 10_000_000;
const BALANCE_MAX_REAIS = 10_000_000;

const MilestoneOutSchema = z.object({
  cents: CentsSchema.describe('Valor do marco em centavos.'),
  label: z.string().describe('O que muda ao chegar lá (texto puro).'),
});

function milestoneOut(m: SavingsMilestone): z.infer<typeof MilestoneOutSchema> {
  return { cents: m.cents, label: sanitizeUntrustedText(m.label, MILESTONE_LABEL_MAX_CHARS) };
}

const GoalOutSchema = z.object({
  goalId: IdSchema,
  name: z.string().describe('Nome da meta (ex.: "Caixinha").'),
  accountId: IdSchema.describe('Conta savings acompanhada (use em set_account_balance).'),
  accountName: z.string(),
  targetCents: CentsSchema.describe('Meta em centavos.'),
  targetDate: CivilDateSchema.nullable().describe('Prazo desejado; null = sem prazo.'),
  milestones: z.array(MilestoneOutSchema).describe('Marcos em ordem crescente de valor.'),
  progress: z.object({
    balanceCents: CentsSchema.describe('Saldo estimado hoje (snapshot + fluxos depois dele).'),
    ratio: z.number().describe('Saldo ÷ meta (1 = 100%; pode passar de 1).'),
    reached: z.boolean().describe('Saldo ≥ meta.'),
    missingCents: CentsSchema.describe('Quanto falta para a meta.'),
    reachedMilestones: z.array(MilestoneOutSchema).describe('Marcos já alcançados.'),
    next: MilestoneOutSchema.extend({
      remainingCents: CentsSchema.describe('Quanto falta para ele.'),
      etaMonth: MonthSchema.nullable().describe(
        'Mês previsto para alcançá-lo no ritmo atual; null sem previsão.',
      ),
    })
      .nullable()
      .describe('Próximo marco (ou a própria meta); null quando a meta foi atingida.'),
    monthlyAverageCents: CentsSchema.describe(
      'Média mensal guardada nos últimos 3 meses fechados (aplicações − resgates).',
    ),
    etaMonth: MonthSchema.nullable().describe('Mês previsto para a meta; null sem previsão.'),
    snapshot: z
      .object({
        date: CivilDateSchema,
        cents: CentsSchema,
        source: BalanceSourceSchema.describe(
          'De onde veio: ofx_ledgerbal (OFX), manual (Yuri) ou pluggy (sincronização).',
        ),
      })
      .nullable()
      .describe(
        'Último saldo informado; null = o Yuri nunca informou (pergunte e use ' +
          'set_account_balance).',
      ),
    snapshotAgeDays: z
      .int()
      .nullable()
      .describe(
        'Dias desde o último saldo informado; null sem snapshot (e sempre null em ' +
          'set_savings_goal, que não traz a data de hoje).',
      ),
    flowsSinceSnapshotCents: CentsSchema.describe(
      'Aplicações − resgates depois do snapshot (já somados ao saldo).',
    ),
    explanation: z.array(z.string()).describe('Contas e premissas em português, para explicar.'),
  }),
});
type GoalOut = z.infer<typeof GoalOutSchema>;

/** Dias corridos entre duas datas civis (YYYY-MM-DD), sem fuso. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

// Campo a campo (nunca `...objeto` da API): o outputSchema publica `additionalProperties: false`.
function goalOut(item: SavingsGoalWithProgress, today: string | null): GoalOut {
  const { goal, progress: p } = item;
  return {
    goalId: goal.id,
    name: sanitizeName(goal.name),
    accountId: goal.accountId,
    accountName: sanitizeName(item.accountName),
    targetCents: goal.targetCents,
    targetDate: goal.targetDate,
    milestones: goal.milestones.map(milestoneOut),
    progress: {
      balanceCents: p.balanceCents,
      ratio: p.ratio,
      reached: p.reached,
      missingCents: p.missingCents,
      reachedMilestones: p.reachedMilestones.map(milestoneOut),
      next:
        p.next === null
          ? null
          : {
              ...milestoneOut(p.next),
              remainingCents: p.next.remainingCents,
              etaMonth: p.next.etaMonth,
            },
      monthlyAverageCents: p.monthlyAverageCents,
      etaMonth: p.etaMonth,
      snapshot:
        p.snapshot === null
          ? null
          : { date: p.snapshot.date, cents: p.snapshot.cents, source: p.snapshot.source },
      snapshotAgeDays:
        p.snapshot === null || today === null ? null : daysBetween(p.snapshot.date, today),
      flowsSinceSnapshotCents: p.flowsSinceSnapshotCents,
      explanation: p.explanation.map((e) => sanitizeUntrustedText(e, EXPLANATION_MAX_CHARS)),
    },
  };
}

export function registerSavingsTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'get_savings_progress',
    {
      title: 'Progresso da Caixinha',
      description:
        'Use para dizer ao Yuri como está a Caixinha (reserva) rumo à meta: saldo estimado, % ' +
        'da meta, marcos alcançados, próximo marco e quanto falta, média guardada nos 3 últimos ' +
        'meses fechados e previsão de chegada, com explanation em português. O saldo é o último ' +
        'informado (snapshot) + aplicações − resgates da conta depois dele; o rendimento só ' +
        'entra com saldo novo. Se snapshot for null ou snapshotAgeDays > 35, pergunte o saldo ' +
        'atual ao Yuri e grave com set_account_balance. items vazio = sem meta (set_savings_goal). ' +
        'Não altera nada.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        today: CivilDateSchema.describe('Hoje em America/Sao_Paulo.'),
        items: z.array(GoalOutSchema),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (_args, api) => {
      const res = await api.call(endpoints.savingsGoalsList, {});
      return { today: res.today, items: res.items.map((i) => goalOut(i, res.today)) };
    },
  );

  defineTool(
    ctx,
    'set_savings_goal',
    {
      title: 'Definir meta da Caixinha',
      description:
        'Use para criar ou mudar a meta de guardar da Caixinha: valor, prazo e marcos (ex.: ' +
        'R$ 1.000 "conta de luz sai do Pix no crédito"). SUBSTITUI a meta inteira: para mudar um ' +
        'marco, leia get_savings_progress e reenvie todos (marco omitido é apagado). Valores em ' +
        'REAIS. Sem accountId, usa a única conta savings. dryRun:true mostra como ficaria sem ' +
        'gravar. Para informar o saldo atual, use set_account_balance. Devolve a meta com o ' +
        'progresso, created e o operationId (desfaça com undo_operation).',
      inputSchema: z.object({
        accountId: IdInput('da conta savings (omita para usar a única)').optional(),
        name: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .default('Caixinha')
          .describe('Nome da meta (padrão "Caixinha").'),
        targetReais: z
          .number()
          .min(0.01)
          .max(TARGET_MAX_REAIS)
          .describe('Meta em REAIS (ex.: 5000 para R$ 5.000,00); convertida para centavos.'),
        targetDate: CivilDateSchema.nullable()
          .default(null)
          .describe('Prazo desejado (YYYY-MM-DD); null = sem prazo.'),
        milestones: z
          .array(
            z.object({
              reais: z
                .number()
                .min(0.01)
                .max(TARGET_MAX_REAIS)
                .describe('Valor do marco em REAIS (ex.: 1500).'),
              label: z
                .string()
                .trim()
                .min(1)
                .max(MILESTONE_LABEL_MAX_CHARS)
                .describe(
                  'O que muda ao chegar lá, texto puro (ex.: "Conta de luz sai do crédito").',
                ),
            }),
          )
          .max(SAVINGS_MILESTONES_MAX)
          .default([])
          .describe(
            `TODOS os marcos (até ${SAVINGS_MILESTONES_MAX}, valores distintos); [] apaga todos.`,
          ),
        dryRun: z.boolean().default(false).describe('true mostra como ficaria, sem gravar.'),
      }),
      outputSchema: z.object({
        dryRun: z.boolean(),
        created: z.boolean().describe('true quando não havia meta para a conta.'),
        goal: GoalOutSchema,
        operationId: OperationIdOut.nullable().describe(
          'Desfaz com undo_operation; null em dryRun.',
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
      const body: SetSavingsGoalBody = {
        name: args.name,
        targetCents: reaisToCents(args.targetReais, 'targetReais'),
        targetDate: args.targetDate,
        milestones: args.milestones.map((m, i) => ({
          cents: reaisToCents(m.reais, `milestones[${i}].reais`),
          label: m.label,
        })),
        dryRun: args.dryRun,
      };
      if (args.accountId) body.accountId = args.accountId;
      const res = await api.call(endpoints.savingsGoalsSet, { body });
      return {
        dryRun: res.dryRun,
        created: res.created,
        goal: goalOut(res.item, null),
        operationId: res.operationId,
      };
    },
  );

  defineTool(
    ctx,
    'set_account_balance',
    {
      title: 'Informar saldo de conta',
      description:
        'Use quando o Yuri disser o saldo de uma conta, principalmente da Caixinha ("minha ' +
        'caixinha tem R$ 2.000"). Grava um saldo manual (snapshot) na data: o saldo passa a ser ' +
        'esse valor + as movimentações depois dela, e o rendimento até ali entra junto. Mesma ' +
        'conta e data substitui o informado antes. Valor em REAIS. Pegue o accountId em ' +
        'get_savings_progress (accountId) ou list_accounts (kind savings); cartão não aceita. ' +
        'dryRun:true mostra o efeito sem gravar. Devolve a conta com o saldo novo, replaced e o ' +
        'operationId (desfaça com undo_operation).',
      inputSchema: z.object({
        accountId: IdInput('da conta (Caixinha: kind savings)'),
        balanceReais: z
          .number()
          .min(-BALANCE_MAX_REAIS)
          .max(BALANCE_MAX_REAIS)
          .describe('Saldo em REAIS (ex.: 2000.50 para R$ 2.000,50); convertido para centavos.'),
        asOf: CivilDateSchema.optional().describe(
          'Data do saldo (YYYY-MM-DD); padrão: hoje em America/Sao_Paulo.',
        ),
        dryRun: z.boolean().default(false).describe('true mostra o efeito sem gravar.'),
      }),
      outputSchema: z.object({
        dryRun: z.boolean(),
        account: AccountOutSchema,
        replaced: z.boolean().describe('true quando substituiu um saldo manual do mesmo dia.'),
        operationId: OperationIdOut.nullable().describe(
          'Desfaz com undo_operation; null em dryRun.',
        ),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args, api) => {
      const body: SetAccountBalanceBody = {
        cents: reaisToCents(args.balanceReais, 'balanceReais'),
        dryRun: args.dryRun,
      };
      if (args.asOf) body.asOf = args.asOf;
      const res = await api.call(endpoints.accountsSetBalance, {
        params: { id: args.accountId },
        body,
      });
      return {
        dryRun: res.dryRun,
        account: compactAccount(res.account),
        replaced: res.replaced,
        operationId: res.operationId,
      };
    },
  );
}
