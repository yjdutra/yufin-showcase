import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { CentsSchema, CivilDateSchema, IdSchema } from '../primitives.ts';
import { InstantSchema } from './ledger-shared.ts';

/**
 * Status derivado (não fica em coluna): `future` (o período ainda não começou), `open` (hoje está
 * no período), `closed` (período encerrado e não quitada) e `paid` (pagamentos cobrem o total, com
 * tolerância de 10 centavos).
 */
export const InvoiceStatusSchema = z.enum(['future', 'open', 'closed', 'paid']);
export type InvoiceStatus = z.infer<typeof InvoiceStatusSchema>;

/**
 * Composição do total, no sentido da fatura (positivo = aumenta o que o Yuri deve). Σ das partes =
 * `totalCents`. Pagamentos recebidos não entram aqui (são transferência; ver `paidCents`).
 */
export const InvoiceCompositionSchema = z.object({
  /** Compras e parcelas (≥ 0). */
  purchasesCents: CentsSchema,
  /** Pix no crédito / limite convertido em saldo (transferência cartão → conta; ≥ 0). */
  pixCreditCents: CentsSchema,
  /** Movimento de dívida: parcelamento de fatura, saldo anterior (com sinal). */
  debtMovementCents: CentsSchema,
  /** Encargos: IOF, juros, multa (≥ 0). */
  feesCents: CentsSchema,
  /** Estornos e créditos (≤ 0). */
  refundsCents: CentsSchema,
});
export type InvoiceComposition = z.infer<typeof InvoiceCompositionSchema>;

export const InvoiceSchema = z.object({
  id: IdSchema,
  accountId: IdSchema,
  dueDate: CivilDateSchema,
  periodStart: CivilDateSchema,
  periodEnd: CivilDateSchema,
  /** Valor da fatura (positivo = devido). */
  totalCents: CentsSchema,
  /** Pagamentos recebidos atribuídos a esta fatura (positivo). */
  paidCents: CentsSchema,
  status: InvoiceStatusSchema,
  composition: InvoiceCompositionSchema,
  transactionCount: z.int().nonnegative(),
  /** Última importação que tocou a fatura. */
  lastImportedAt: InstantSchema.nullable(),
});
export type Invoice = z.infer<typeof InvoiceSchema>;

export const ListInvoicesQuerySchema = z.object({
  /** Cartão; omitido = todos os cartões. */
  accountId: IdSchema.optional(),
  /** Faixa de vencimento (inclusiva). */
  dueFrom: CivilDateSchema.optional(),
  dueTo: CivilDateSchema.optional(),
});
export type ListInvoicesQuery = z.input<typeof ListInvoicesQuerySchema>;

/** Ordem: vencimento decrescente. */
export const InvoiceListSchema = z.object({ items: z.array(InvoiceSchema) });
export type InvoiceList = z.infer<typeof InvoiceListSchema>;

export const InvoiceDetailSchema = InvoiceSchema.extend({
  /** Vizinhas do mesmo cartão (navegação ‹ ›). */
  previousId: IdSchema.nullable(),
  nextId: IdSchema.nullable(),
});
export type InvoiceDetail = z.infer<typeof InvoiceDetailSchema>;

export const invoicesList = defineEndpoint({
  id: 'invoices.list',
  method: 'GET',
  path: '/api/invoices',
  query: ListInvoicesQuerySchema,
  response: InvoiceListSchema,
  auth: 'authenticated',
  summary: 'Faturas por cartão, com total, pago, status derivado e composição.',
});

export const invoicesGet = defineEndpoint({
  id: 'invoices.get',
  method: 'GET',
  path: '/api/invoices/:id',
  params: z.object({ id: IdSchema }),
  response: InvoiceDetailSchema,
  auth: 'authenticated',
  summary: 'Uma fatura (os lançamentos vêm de transactions.list com invoiceId).',
});
