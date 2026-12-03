import { describe, expect, it } from 'vitest';
import { nubankFixture } from '../test/fixtures.ts';
import { parseCivilDate } from './civil-date.ts';
import { prepareEntries } from './import/idempotency.ts';
import { parseNubankCardCsv } from './import/nubank-card-csv.ts';
import { invoiceStatus, invoiceTotals, paymentCoverage } from './invoice.ts';
import { type Cents, cents, sumCents } from './money.ts';

describe('invoiceTotals', () => {
  const lines = prepareEntries(
    parseNubankCardCsv(nubankFixture('fatura-fechada.csv'), { fileName: 'Nubank_2026-03-08.csv' }),
  ).map((e) => ({
    amountCents: e.amountCents,
    kind: e.classification.kind,
    lineClass: e.classification.lineClass,
  }));
  const t = invoiceTotals(lines);

  it('composição da fixture (sentido da fatura)', () => {
    expect(t.composition).toEqual({
      purchasesCents: 153_995, // compras, parcelas e o lançamento tardio
      pixCreditCents: 276_000, // 1.140 + 520 + 1.100
      debtMovementCents: 30_000,
      feesCents: 175,
      refundsCents: -3_000,
    });
    expect(t.paymentsCents).toBe(250_000);
  });

  it('Σ composição = total = −Σ linhas sem pagamento', () => {
    expect(sumCents(Object.values(t.composition))).toBe(t.totalCents);
    expect(t.totalCents).toBe(457_170);
  });

  it.each([
    ['fatura vazia', [], 0],
    [
      'só estorno (saldo credor)',
      [{ amountCents: cents(3000), kind: 'regular' as const, lineClass: 'refund' }],
      -3000,
    ],
    [
      'manual sem classe',
      [{ amountCents: cents(-500), kind: 'regular' as const, lineClass: null }],
      500,
    ],
  ])('%s → total %d', (_l, ls, total) => {
    expect(invoiceTotals(ls).totalCents).toBe(total);
  });
});

describe('paymentCoverage (tolerância de 10 centavos)', () => {
  it.each([
    [100_000, 100_000, 'paid', 0],
    [100_000, 100_005, 'paid', 5],
    [100_000, 100_007, 'paid', 7],
    [100_000, 100_010, 'paid', 10],
    [100_000, 100_011, 'overpaid', 11],
    [100_000, 99_990, 'paid', -10],
    [100_000, 99_989, 'partial', -11],
    [100_000, 0, 'unpaid', -100_000],
    [0, 0, 'paid', 0],
    [-3_000, 0, 'paid', 3_000],
  ])('total %d, pago %d → %s', (total, paid, coverage, diff) => {
    expect(paymentCoverage(cents(total), cents(paid))).toEqual({ coverage, differenceCents: diff });
  });
});

describe('invoiceStatus', () => {
  const inv = (total: number, paid: number) => ({
    periodStart: parseCivilDate('2026-09-01'),
    periodEnd: parseCivilDate('2026-09-30'),
    totalCents: cents(total) as Cents,
    paidCents: cents(paid) as Cents,
  });
  it.each([
    ['2026-08-31', 1000, 0, 'future'],
    ['2026-09-01', 1000, 0, 'open'],
    ['2026-09-30', 1000, 1000, 'open'],
    ['2026-10-01', 1000, 0, 'closed'],
    ['2026-10-09', 1000, 993, 'paid'],
    ['2026-10-09', 1000, 500, 'closed'],
    ['2026-10-09', 0, 0, 'paid'],
    ['2026-10-09', 1000, 2000, 'paid'],
  ])('hoje %s, total %d, pago %d → %s', (today, total, paid, status) => {
    expect(invoiceStatus(inv(total, paid), parseCivilDate(today))).toBe(status);
  });
});
