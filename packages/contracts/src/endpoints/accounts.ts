import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { CentsSchema, CivilDateSchema, IdSchema } from '../primitives.ts';
import { AccountKindSchema, BalanceSourceSchema, InstantSchema } from './ledger-shared.ts';

/**
 * Estratégia de ciclo da fatura (só cartão; `invoiceCycleFor` no domínio). `calendarMonth`: a
 * fatura cobre o mês civil anterior ao vencimento (confirmado nos extratos do Yuri, vencimento dia
 * 08). `dueMinusDays`: fecha `closingOffsetDays` dias antes do vencimento.
 */
export const CycleStrategySchema = z.enum(['calendarMonth', 'dueMinusDays']);
export type CycleStrategy = z.infer<typeof CycleStrategySchema>;

/**
 * Saldo da conta: âncora (último saldo conhecido, ex.: `LEDGERBAL` do OFX) + Σ lançamentos depois
 * dela. `null` quando a conta ainda não tem âncora (ex.: só CSV importado, ou cartão).
 */
export const AccountBalanceSchema = z.object({
  /** Saldo calculado (centavos; positivo = a favor do Yuri). */
  cents: CentsSchema,
  /** Data civil a que o saldo se refere (maior entre a âncora e o último lançamento). */
  asOf: CivilDateSchema,
  anchor: z.object({
    date: CivilDateSchema,
    cents: CentsSchema,
    source: BalanceSourceSchema,
  }),
});
export type AccountBalance = z.infer<typeof AccountBalanceSchema>;

export const AccountSchema = z.object({
  id: IdSchema,
  kind: AccountKindSchema,
  name: z.string(),
  institution: z.string(),
  /** Cartão principal (só um por tipo). */
  isPrimary: z.boolean(),
  /** Só cartão; `null` na conta corrente. */
  cycleStrategy: CycleStrategySchema.nullable(),
  /** Só cartão (1–28). */
  dueDay: z.int().min(1).max(28).nullable(),
  /** Só com `dueMinusDays`. */
  closingOffsetDays: z.int().min(1).max(20).nullable(),
  /** Só cartão; limite total em centavos, quando informado. */
  creditLimitCents: CentsSchema.nullable(),
  balance: AccountBalanceSchema.nullable(),
  /** Data civil do lançamento mais antigo (não apagado), ou `null` (limite do seletor de mês). */
  firstTransactionDate: CivilDateSchema.nullable(),
  /** Data civil do lançamento mais recente (não apagado), ou `null`. */
  lastTransactionDate: CivilDateSchema.nullable(),
  transactionCount: z.int().nonnegative(),
  createdAt: InstantSchema,
});
export type Account = z.infer<typeof AccountSchema>;

export const AccountListSchema = z.object({ items: z.array(AccountSchema) });
export type AccountList = z.infer<typeof AccountListSchema>;

export const AccountIdParamsSchema = z.object({ id: IdSchema });

/** Campos editáveis. Campos de cartão em conta corrente → 400 `BAD_REQUEST`. */
export const UpdateAccountBodySchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    isPrimary: z.literal(true).optional(),
    cycleStrategy: CycleStrategySchema.optional(),
    dueDay: z.int().min(1).max(28).optional(),
    closingOffsetDays: z.int().min(1).max(20).nullable().optional(),
    creditLimitCents: CentsSchema.nonnegative().nullable().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), {
    message: 'Informe ao menos um campo.',
  });
export type UpdateAccountBody = z.infer<typeof UpdateAccountBodySchema>;

export const UpdateAccountResultSchema = z.object({
  account: AccountSchema,
  operationId: IdSchema,
});
export type UpdateAccountResult = z.infer<typeof UpdateAccountResultSchema>;

export const accountsList = defineEndpoint({
  id: 'accounts.list',
  method: 'GET',
  path: '/api/accounts',
  response: AccountListSchema,
  auth: 'authenticated',
  summary: 'Contas e cartões, com saldo ancorado (ou null) e data do último lançamento.',
});

export const accountsUpdate = defineEndpoint({
  id: 'accounts.update',
  method: 'PATCH',
  path: '/api/accounts/:id',
  params: AccountIdParamsSchema,
  body: UpdateAccountBodySchema,
  response: UpdateAccountResultSchema,
  auth: 'authenticated',
  summary: 'Altera nome, cartão principal, ciclo, vencimento ou limite de uma conta.',
});
