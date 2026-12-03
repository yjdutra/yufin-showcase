import { type CivilDate, parseCivilDate } from './civil-date.ts';
import type { LedgerKind } from './import/classify.ts';
import { type Cents, cents, negateCents, subCents, sumCents } from './money.ts';

/**
 * Totais, composição e status da fatura (derivados; ADR 0012). Valores **no sentido da fatura**:
 * positivo = aumenta o que o Yuri deve (o oposto do sinal do domínio no cartão).
 *
 * - total = −Σ linhas da fatura, exceto pagamentos recebidos (`invoice_payment`);
 * - composição: compras + Pix no crédito/limite convertido + movimento de dívida + encargos +
 *   estornos/créditos = total;
 * - pagamentos: Σ dos "Pagamento recebido" (positivo). O pagamento que aparece no arquivo da
 *   fatura N quita a fatura N−1 (atribuição feita pelo serviço/reconciliação).
 */

/** Tolerância entre pagamento e total (diferença de 5 a 7 centavos observada; provável arredondamento). */
export const INVOICE_PAYMENT_TOLERANCE_CENTS = 10;

export interface InvoiceLine {
  /** Sinal do domínio (compra < 0). */
  readonly amountCents: Cents;
  readonly kind: LedgerKind;
  /** `line_class` (pode ser nulo em lançamento manual). */
  readonly lineClass: string | null;
}

export interface InvoiceComposition {
  readonly purchasesCents: Cents;
  readonly pixCreditCents: Cents;
  readonly debtMovementCents: Cents;
  readonly feesCents: Cents;
  readonly refundsCents: Cents;
}

export interface InvoiceTotals {
  readonly totalCents: Cents;
  readonly composition: InvoiceComposition;
  /** Pagamentos recebidos dentro deste arquivo/fatura (positivo). */
  readonly paymentsCents: Cents;
}

const FEE_CLASSES = new Set(['iof']);
const PIX_CLASSES = new Set(['pix_credit', 'credit_limit_conversion']);

type Bucket = keyof InvoiceComposition | 'payments';

function bucketOf(l: InvoiceLine): Bucket {
  const cls = l.lineClass ?? '';
  if (cls === 'invoice_payment') return 'payments';
  if (PIX_CLASSES.has(cls)) return 'pixCreditCents';
  if (l.kind === 'debt_movement' || cls === 'invoice_installment') return 'debtMovementCents';
  if (FEE_CLASSES.has(cls)) return 'feesCents';
  if (l.kind === 'transfer') return l.amountCents > 0 ? 'payments' : 'pixCreditCents';
  if (cls === 'refund') return 'refundsCents';
  return l.amountCents > 0 ? 'refundsCents' : 'purchasesCents';
}

export function invoiceTotals(lines: readonly InvoiceLine[]): InvoiceTotals {
  const acc: Record<Bucket, Cents[]> = {
    purchasesCents: [],
    pixCreditCents: [],
    debtMovementCents: [],
    feesCents: [],
    refundsCents: [],
    payments: [],
  };
  for (const l of lines) acc[bucketOf(l)].push(cents(l.amountCents));
  const owed = (xs: Cents[]) => negateCents(sumCents(xs));
  const composition: InvoiceComposition = {
    purchasesCents: owed(acc.purchasesCents),
    pixCreditCents: owed(acc.pixCreditCents),
    debtMovementCents: owed(acc.debtMovementCents),
    feesCents: owed(acc.feesCents),
    refundsCents: owed(acc.refundsCents),
  };
  return {
    totalCents: sumCents(Object.values(composition)),
    composition,
    paymentsCents: sumCents(acc.payments),
  };
}

export type PaymentCoverage = 'paid' | 'partial' | 'unpaid' | 'overpaid';

/**
 * Compara pago × total com tolerância (padrão 10 centavos): |pago − total| ≤ tol → `paid`;
 * pago = 0 e total > tol → `unpaid`; pago < total − tol → `partial`; pago > total + tol →
 * `overpaid` (saldo credor). Total ≤ tol sem pagamento conta como `paid` (nada a pagar).
 */
export function paymentCoverage(
  totalCents: Cents,
  paidCents: Cents,
  toleranceCents: number = INVOICE_PAYMENT_TOLERANCE_CENTS,
): { coverage: PaymentCoverage; differenceCents: Cents } {
  const differenceCents = subCents(paidCents, totalCents);
  if (Math.abs(differenceCents) <= toleranceCents) return { coverage: 'paid', differenceCents };
  if (differenceCents > 0) {
    return {
      coverage: totalCents <= toleranceCents && paidCents === 0 ? 'paid' : 'overpaid',
      differenceCents,
    };
  }
  return { coverage: paidCents === 0 ? 'unpaid' : 'partial', differenceCents };
}

export type InvoiceStatus = 'future' | 'open' | 'closed' | 'paid';

/**
 * Status derivado: `future` (hoje < início do período), `open` (hoje no período), `paid`
 * (período encerrado e pagamentos cobrem o total com tolerância, ou nada a pagar), `closed`
 * (o resto). `today` é sempre parâmetro.
 */
export function invoiceStatus(
  invoice: {
    readonly periodStart: CivilDate;
    readonly periodEnd: CivilDate;
    readonly totalCents: Cents;
    readonly paidCents: Cents;
  },
  today: CivilDate,
  toleranceCents: number = INVOICE_PAYMENT_TOLERANCE_CENTS,
): InvoiceStatus {
  const t = parseCivilDate(today);
  if (t < invoice.periodStart) return 'future';
  if (t <= invoice.periodEnd) return 'open';
  const { coverage } = paymentCoverage(invoice.totalCents, invoice.paidCents, toleranceCents);
  return coverage === 'paid' || coverage === 'overpaid' ? 'paid' : 'closed';
}
