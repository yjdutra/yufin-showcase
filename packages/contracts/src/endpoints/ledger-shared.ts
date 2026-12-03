import { z } from 'zod';
import { ChannelSchema, IdSchema } from '../primitives.ts';

/** Instante técnico (ISO 8601 com offset). Datas de lançamento usam `CivilDateSchema`. */
export const InstantSchema = z.iso.datetime({ offset: true });

/** Cursor opaco de paginação (devolvido em `nextCursor`; o cliente só repassa). */
export const CursorSchema = z.string().min(1).max(512);

/** Tamanho de página padrão e teto por chamada. */
export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;

/** `limit` de query (chega como string; coerção). */
export const PageLimitSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(MAX_PAGE_LIMIT)
  .default(DEFAULT_PAGE_LIMIT);

/** Página com cursor: `nextCursor` nulo quando acabou. */
export function pageOf<T extends z.ZodType>(item: T) {
  return z.object({ items: z.array(item), nextCursor: CursorSchema.nullable() });
}

/** Referência curta a uma operação (ex.: operações que bloqueiam um undo). */
export const OperationRefSchema = z.object({
  id: IdSchema,
  action: z.string(),
  channel: ChannelSchema,
  createdAt: InstantSchema,
});
export type OperationRef = z.infer<typeof OperationRefSchema>;

/**
 * Tipo de conta. `checking` = conta corrente; `credit_card` = cartão; `savings` = reserva (a
 * Caixinha do Nubank: não recebe extrato, o saldo vem de snapshot manual + aplicações e resgates
 * da conta corrente).
 */
export const AccountKindSchema = z.enum(['checking', 'credit_card', 'savings']);
export type AccountKind = z.infer<typeof AccountKindSchema>;

/** Tipos de conta que recebem extrato (importação e regras de categoria). */
export const StatementAccountKindSchema = z.enum(['checking', 'credit_card']);
export type StatementAccountKind = z.infer<typeof StatementAccountKindSchema>;

/**
 * Natureza contábil do lançamento (ADR 0012): só `regular` entra em gasto e receita. `transfer` é
 * perna de transferência (pagamento de fatura, Pix no crédito); `debt_movement` é movimento de
 * dívida (parcelamento de fatura, saldo anterior), nunca despesa.
 */
export const TransactionKindSchema = z.enum(['regular', 'transfer', 'debt_movement']);
export type TransactionKind = z.infer<typeof TransactionKindSchema>;

/**
 * Origem de um snapshot de saldo: `ofx_ledgerbal` (OFX importado), `manual` (informado pelo Yuri)
 * ou `pluggy` (sincronização automática; Etapa 05).
 */
export const BalanceSourceSchema = z.enum(['ofx_ledgerbal', 'manual', 'pluggy']);
export type BalanceSource = z.infer<typeof BalanceSourceSchema>;

/** Por que um lançamento foi para soft delete. */
export const DeletedReasonSchema = z.enum(['user', 'import_replaced', 'undo']);
export type DeletedReason = z.infer<typeof DeletedReasonSchema>;
