import { z } from 'zod';
import { MONTH_PATTERN } from './format.ts';

// Search params das telas (docs/ux/telas/shell.md e lancamentos.md). Valor inválido é ignorado
// (vira `undefined` e a tela cai no padrão), nunca erro.

const month = z.string().regex(MONTH_PATTERN).optional().catch(undefined);
const uuid = z.uuidv7().optional().catch(undefined);

export const OverviewSearchSchema = z.object({ mes: month });
export type OverviewSearch = z.infer<typeof OverviewSearchSchema>;

/** Plano: o `mes` só afeta o card "Metas do mês". */
export const PlanSearchSchema = z.object({ mes: month });
export type PlanSearch = z.infer<typeof PlanSearchSchema>;

export const TransactionKindFilterSchema = z.enum(['regular', 'transfer', 'debt_movement']);
export type TransactionKindFilter = z.infer<typeof TransactionKindFilterSchema>;

export const TransactionsSearchSchema = z.object({
  mes: month,
  fatura: uuid,
  q: z.string().trim().min(1).max(200).optional().catch(undefined),
  conta: uuid,
  tipo: TransactionKindFilterSchema.optional().catch(undefined),
  /** Categoria (grupo inclui as filhas) ou `sem` = sem categoria. */
  cat: z
    .union([z.literal('sem'), z.uuidv7()])
    .optional()
    .catch(undefined),
  /** Entidade (apelido). */
  entidade: uuid,
  /** `tudo` = sem recorte de mês (vindo de Entidades com "Todo o período"). */
  periodo: z.literal('tudo').optional().catch(undefined),
});
export type TransactionsSearch = z.infer<typeof TransactionsSearchSchema>;

export const MerchantsSearchSchema = z.object({
  q: z.string().trim().min(1).max(200).optional().catch(undefined),
  /** Só as entidades com lançamento sem categoria. */
  sem: z.boolean().optional().catch(undefined),
  /** Mês dos totais; ausente = todo o período. */
  mes: month,
});
export type MerchantsSearch = z.infer<typeof MerchantsSearchSchema>;

/** Lê `mes` de qualquer search (a navegação principal repassa entre Visão geral e Lançamentos). */
export function monthFromSearch(search: unknown): string | undefined {
  if (typeof search !== 'object' || search === null) return undefined;
  const value = (search as { mes?: unknown }).mes;
  return typeof value === 'string' && MONTH_PATTERN.test(value) ? value : undefined;
}
