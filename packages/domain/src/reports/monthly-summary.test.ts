import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CATEGORY_TAXONOMY } from '../categories/taxonomy.ts';
import {
  lastMonths,
  monthlySummary,
  monthOf,
  overview,
  parseMonth,
  type SummaryCategory,
  type SummaryTransaction,
} from './monthly-summary.ts';

/** Categorias do seed com id = key. */
const CATS: SummaryCategory[] = CATEGORY_TAXONOMY.map((c) => ({
  id: c.key,
  parentId: c.parentKey,
  name: c.name,
  kind: c.kind,
  color: c.color,
  icon: c.icon,
  systemKey: c.systemKey,
}));

let seq = 0;
const tx = (
  date: string,
  amountCents: number,
  categoryId: string | null,
  extra: Partial<SummaryTransaction> = {},
): SummaryTransaction => ({
  id: `t${++seq}`,
  date,
  amountCents,
  kind: 'regular',
  categoryId,
  description: 'Padaria Exemplo',
  accountKind: 'credit_card',
  ...extra,
});

const sum = (month: string, txs: SummaryTransaction[], options = {}) =>
  monthlySummary({ month, transactions: txs, categories: CATS, options });

describe('monthlySummary: fórmulas', () => {
  it('gastos, receitas, resultado e encargos (exemplo)', () => {
    const s = sum('2026-09', [
      tx('2026-09-01', -150000, 'moradia.aluguel'),
      tx('2026-09-02', -8000, 'alimentacao.mercado'),
      tx('2026-09-03', -2000, 'alimentacao.restaurantes'),
      tx('2026-09-04', -210, 'encargos.iof_internacional'),
      tx('2026-09-05', 500000, 'receitas.salario', { accountKind: 'checking' }),
      tx('2026-09-06', 2500, 'receitas.cashback', { accountKind: 'checking' }),
    ]);
    expect(s.expensesCents).toBe(160210);
    expect(s.incomeCents).toBe(502500);
    expect(s.resultCents).toBe(342290);
    expect(s.feesCents).toBe(210);
    expect(s.transactionCount).toBe(6);
    expect(s.expensesByCategory.map((g) => [g.id, g.cents, g.count])).toEqual([
      ['moradia', 150000, 1],
      ['alimentacao', 10000, 2],
      ['encargos', 210, 1],
    ]);
    expect(s.expensesByCategory[1]?.children.map((c) => [c.id, c.cents])).toEqual([
      ['alimentacao.mercado', 8000],
      ['alimentacao.restaurantes', 2000],
    ]);
    expect(s.expensesByCategory[2]).toMatchObject({ color: 'interest', icon: 'Percent' });
    expect(s.incomeByCategory.map((g) => [g.id, g.cents])).toEqual([['receitas', 502500]]);
  });

  it.each<[string, Partial<SummaryTransaction>, number | null]>([
    [
      'transferência (pagamento de fatura)',
      { kind: 'transfer', lineClass: 'invoice_payment' },
      -500000,
    ],
    ['Pix no crédito no cartão', { kind: 'transfer', lineClass: 'pix_credit' }, -114000],
    ['parcelamento de fatura', { kind: 'debt_movement', lineClass: 'invoice_installment' }, -30000],
  ])('não entra em gastos nem receitas: %s', (_l, extra, amount) => {
    const base = [tx('2026-09-10', -1000, 'alimentacao.mercado')];
    const s = sum('2026-09', [...base, tx('2026-09-10', amount ?? 0, null, extra)]);
    expect(s.expensesCents).toBe(1000);
    expect(s.incomeCents).toBe(0);
    expect(s.excluded.count).toBe(1);
    expect(s.uncategorized.count).toBe(0);
  });

  it('regular com categoria de transferência/dívida fica de fora', () => {
    const s = sum('2026-09', [
      tx('2026-09-10', -1000, 'transferencia.entre_contas'),
      tx('2026-09-10', -2000, 'movimento_divida.saldo_anterior'),
    ]);
    expect(s.expensesCents).toBe(0);
    expect(s.excluded.count).toBe(2);
  });

  it('estorno abate a categoria: com categoria própria, herdada da compra e sem original', () => {
    const buy = tx('2026-08-28', -10000, 'compras.roupas');
    const s = sum('2026-09', [
      buy,
      tx('2026-09-02', -5000, 'compras.roupas'),
      tx('2026-09-03', 1000, 'compras.roupas', { lineClass: 'refund' }),
      tx('2026-09-04', 3000, null, { lineClass: 'refund', relatedTransactionId: buy.id }),
      tx('2026-09-05', 700, null, { lineClass: 'refund' }),
      tx('2026-09-06', 400, 'estornos', { lineClass: 'refund' }),
    ]);
    // compras.roupas: 5000 − 1000 − 3000 = 1000; sem categoria: −700; estornos: −400
    expect(s.expensesByCategory.find((g) => g.id === 'compras')?.cents).toBe(1000);
    expect(s.expensesByCategory.find((g) => g.id === 'estornos')?.cents).toBe(-400);
    expect(s.uncategorized).toMatchObject({ count: 1, cents: -700 });
    expect(s.expensesCents).toBe(-100);
    expect(s.incomeCents).toBe(0);
  });

  it('entrada sem categoria fica pendente (não é receita), salvo opção', () => {
    const txs = [
      tx('2026-09-10', 1234, null, { accountKind: 'checking', description: 'Crédito em conta' }),
      tx('2026-09-11', 2000, 'a_classificar', { accountKind: 'checking' }),
      tx('2026-09-12', -500, null),
    ];
    const s = sum('2026-09', txs);
    expect(s.incomeCents).toBe(0);
    expect(s.expensesCents).toBe(500);
    expect(s.uncategorized).toEqual({ count: 3, cents: 500, inflowCount: 2, inflowCents: 3234 });
    expect(sum('2026-09', txs, { uncategorizedInflow: 'income' }).incomeCents).toBe(3234);
  });

  it('categoria desconhecida vira sem categoria com aviso', () => {
    const s = sum('2026-09', [tx('2026-09-10', -100, 'nao-existe')]);
    expect(s.uncategorized.cents).toBe(100);
    expect(s.warnings).toHaveLength(1);
  });

  it('lançamento direto no grupo aparece como filha com o id do grupo', () => {
    const s = sum('2026-09', [
      tx('2026-09-10', -100, 'moradia'),
      tx('2026-09-10', -50, 'moradia.gas'),
    ]);
    expect(s.expensesByCategory[0]?.children.map((c) => c.id)).toEqual(['moradia', 'moradia.gas']);
  });

  it.each([
    ['fevereiro bissexto', '2028-02', ['2028-02-29', '2028-02-01'], ['2028-03-01', '2028-01-31']],
    ['virada de ano', '2026-12', ['2026-12-31', '2026-12-01'], ['2027-01-01', '2026-11-30']],
    ['dia 31', '2026-08', ['2026-08-31'], ['2026-09-01']],
  ])('competência pela data: %s', (_l, month, inside, outside) => {
    const txs = [...inside, ...outside].map((d) => tx(d, -100, 'alimentacao.mercado'));
    expect(sum(month, txs).expensesCents).toBe(100 * inside.length);
  });

  it('valor zero conta como lançamento e não muda totais', () => {
    const s = sum('2026-09', [tx('2026-09-10', 0, 'alimentacao.mercado')]);
    expect(s).toMatchObject({ expensesCents: 0, incomeCents: 0, transactionCount: 1 });
  });

  it('mês inválido lança', () => {
    expect(() => sum('2026-13', [])).toThrow(RangeError);
  });
});

describe('monthlySummary: maiores entidades', () => {
  it('agrupa por apelido (merchant) ou pela chave; sem encargos; empate pela chave', () => {
    const merchant = { id: 'm1', name: 'Marmita da frente' };
    const s = sum('2026-09', [
      tx('2026-09-01', -1500, 'alimentacao.marmita', { merchant, description: 'Mariaexemplo' }),
      tx('2026-09-02', -1500, 'alimentacao.marmita', { merchant, description: 'Mariaexemplo' }),
      tx('2026-09-03', -2500, 'transporte.aplicativo', { description: 'Dl *Zoomrides' }),
      tx('2026-09-04', -900, 'transporte.aplicativo', { description: 'Dl*Zoomrides' }),
      tx('2026-09-05', 400, 'transporte.aplicativo', {
        description: 'Estorno de "Dl *Zoomrides" (Zoom)',
        lineClass: 'refund',
      }),
      tx('2026-09-06', -7500, 'pessoas.servicos', {
        accountKind: 'checking',
        description:
          'Transferência enviada pelo Pix - FULANO DE TAL - •••.123.456-•• - BANCO EXEMPLO S.A. (0001) Agência: 1 Conta: 1-0',
      }),
      tx('2026-09-07', -9000, 'encargos.iof_internacional', { description: 'IOF de "Servico"' }),
      tx('2026-09-08', 500000, 'receitas.salario', { accountKind: 'checking' }),
    ]);
    expect(s.topMerchants).toEqual([
      { key: 'PIX:FULANO DE TAL', merchantId: null, name: 'Fulano de Tal', cents: 7500, count: 1 },
      { key: 'ZOOMRIDES', merchantId: null, name: 'Zoomrides', cents: 3000, count: 3 },
      { key: 'merchant:m1', merchantId: 'm1', name: 'Marmita da frente', cents: 3000, count: 2 },
    ]);
  });

  it('expensesByMerchant: todas as entidades identificadas, sem corte, mesma regra de gasto', () => {
    const a = { id: 'm-a', name: 'Mercearia Exemplo' };
    const b = { id: 'm-b', name: 'Bar Exemplo' };
    const c = { id: 'm-c', name: 'Loja Exemplo' };
    const s = sum(
      '2026-09',
      [
        tx('2026-09-01', -4000, 'alimentacao.mercado', { merchant: a }),
        tx('2026-09-02', -1000, null, { merchant: a }),
        tx('2026-09-03', 500, 'alimentacao.mercado', { merchant: a, lineClass: 'refund' }),
        tx('2026-09-03', -200, 'encargos.iof_internacional', { merchant: a }),
        tx('2026-09-04', -9000, 'lazer.eventos', { merchant: b }),
        tx('2026-09-05', 300, 'compras.roupas', { merchant: c, lineClass: 'refund' }),
        tx('2026-09-06', -7000, null, { merchant: b, kind: 'transfer', lineClass: 'reserve' }),
        tx('2026-09-07', -7000, 'transferencia.reserva', { merchant: b }),
        tx('2026-09-08', 900000, 'receitas.salario', { merchant: c, accountKind: 'checking' }),
        tx('2026-10-01', -100, 'lazer.eventos', { merchant: b }),
        tx('2026-09-09', -50, 'compras.diversos'),
      ],
      { topMerchants: 1 },
    );
    expect(s.topMerchants).toHaveLength(1);
    expect(s.expensesByMerchant).toEqual([
      { merchantId: 'm-b', cents: 9000, committedCents: 0, count: 1 },
      { merchantId: 'm-a', cents: 4500, committedCents: 0, count: 3 },
      { merchantId: 'm-c', cents: -300, committedCents: 0, count: 1 },
    ]);
  });

  it('respeita o limite', () => {
    const txs = ['A', 'B', 'C'].map((d, i) =>
      tx('2026-09-01', -(i + 1) * 100, 'compras.diversos', { description: `Loja ${d}` }),
    );
    expect(sum('2026-09', txs, { topMerchants: 2 }).topMerchants.map((m) => m.key)).toEqual([
      'LOJA C',
      'LOJA B',
    ]);
    expect(sum('2026-09', txs, { topMerchants: 0 }).topMerchants).toEqual([]);
  });
});

describe('monthlySummary: parcelas antigas (committedCents)', () => {
  const loja = { id: 'm-loja', name: 'Loja Exemplo' };
  const inst = (number: number, count: number) => ({ installment: { number, count } });

  it.each<[string, Partial<SummaryTransaction>, number]>([
    ['à vista', {}, 0],
    ['installment null', { installment: null }, 0],
    ['parcela única 1/1', inst(1, 1), 0],
    ['1ª parcela 1/10 é compra nova', inst(1, 10), 0],
    ['2ª parcela 2/10 é parcela antiga', inst(2, 10), 5000],
    ['última parcela 10/10', inst(10, 10), 5000],
  ])('%s', (_l, extra, committed) => {
    const s = sum('2026-10', [
      tx('2026-10-01', -5000, 'compras.roupas', { merchant: loja, ...extra }),
    ]);
    expect(s.expensesByCategory[0]?.committedCents).toBe(committed);
    expect(s.expensesByCategory[0]?.children[0]?.committedCents).toBe(committed);
    expect(s.expensesByMerchant[0]?.committedCents).toBe(committed);
    expect(s.warnings).toEqual([]);
  });

  it('mistura: pai soma as filhas; estorno com parcela abate parcelas, sem parcela abate novas', () => {
    const s = sum('2026-10', [
      tx('2026-10-01', -3000, 'compras.roupas', { merchant: loja, ...inst(3, 6) }),
      tx('2026-10-02', -2000, 'compras.roupas', { merchant: loja, ...inst(1, 4) }),
      tx('2026-10-03', -1500, 'compras.eletronicos', inst(2, 2)),
      tx('2026-10-04', -700, 'compras.roupas', { merchant: loja }),
      tx('2026-10-05', 1000, 'compras.roupas', {
        merchant: loja,
        lineClass: 'refund',
        ...inst(3, 6),
      }),
      tx('2026-10-06', 200, 'compras.roupas', { merchant: loja, lineClass: 'refund' }),
      // não contam: transferência parcelada (Pix no crédito) e parcelamento de fatura
      tx('2026-10-07', -9000, null, { kind: 'transfer', lineClass: 'pix_credit', ...inst(2, 3) }),
      tx('2026-10-08', -8000, null, {
        kind: 'debt_movement',
        lineClass: 'invoice_installment',
        ...inst(2, 5),
      }),
      // encargo parcelado entra no grupo encargos, não na entidade
      tx('2026-10-09', -100, 'encargos.iof_internacional', { merchant: loja, ...inst(2, 2) }),
      // outro mês
      tx('2026-11-01', -3000, 'compras.roupas', { merchant: loja, ...inst(4, 6) }),
    ]);
    const compras = s.expensesByCategory.find((g) => g.id === 'compras');
    expect(compras).toMatchObject({ cents: 6000, committedCents: 3500 });
    expect(compras?.children.map((c) => [c.id, c.cents, c.committedCents])).toEqual([
      ['compras.roupas', 4500, 2000],
      ['compras.eletronicos', 1500, 1500],
    ]);
    expect(s.expensesByCategory.find((g) => g.id === 'encargos')?.committedCents).toBe(100);
    expect(s.expensesByMerchant).toEqual([
      { merchantId: 'm-loja', cents: 4500, committedCents: 2000, count: 5 },
    ]);
  });

  it.each([
    [0, 3],
    [4, 3],
    [1.5, 3],
  ])('parcela malformada %s/%s: compra nova com aviso', (number, count) => {
    const s = sum('2026-10', [
      tx('2026-10-01', -5000, 'compras.roupas', { installment: { number, count } }),
    ]);
    expect(s.expensesByCategory[0]?.committedCents).toBe(0);
    expect(s.warnings).toHaveLength(1);
  });
});

const leaves = CATEGORY_TAXONOMY.filter(
  (c) => !CATEGORY_TAXONOMY.some((k) => k.parentKey === c.key),
).map((c) => c.key);

const arbTx = fc.record({
  day: fc.integer({ min: 1, max: 30 }),
  amountCents: fc.integer({ min: -500000, max: 500000 }),
  categoryId: fc.option(fc.constantFrom(...leaves), { nil: null }),
  kind: fc.constantFrom(
    'regular',
    'regular',
    'regular',
    'transfer',
    'debt_movement',
  ) as fc.Arbitrary<SummaryTransaction['kind']>,
  refund: fc.boolean(),
});

interface ArbTx {
  day: number;
  amountCents: number;
  categoryId: string | null;
  kind: SummaryTransaction['kind'];
  refund: boolean;
}

const build = (xs: readonly ArbTx[]) =>
  xs.map((x, i) =>
    tx(`2026-09-${String(x.day).padStart(2, '0')}`, x.amountCents, x.categoryId, {
      id: `p${i}`,
      kind: x.kind,
      lineClass: x.refund ? 'refund' : null,
    }),
  );

describe('monthlySummary: propriedades', () => {
  it('Σ categorias de gasto + sem categoria = gastos; resultado = receitas − gastos', () => {
    fc.assert(
      fc.property(fc.array(arbTx, { maxLength: 30 }), (xs) => {
        const s = sum('2026-09', build(xs));
        const byCat = s.expensesByCategory.reduce((a, g) => a + g.cents, 0);
        expect(byCat + s.uncategorized.cents).toBe(s.expensesCents);
        for (const g of s.expensesByCategory) {
          expect(g.children.reduce((a, c) => a + c.cents, 0)).toBe(g.cents);
        }
        expect(s.incomeByCategory.reduce((a, g) => a + g.cents, 0)).toBe(s.incomeCents);
        expect(s.resultCents).toBe(s.incomeCents - s.expensesCents);
        const fees = s.expensesByCategory.filter((g) => g.kind === 'fee');
        expect(fees.reduce((a, g) => a + g.cents, 0)).toBe(s.feesCents);
      }),
    );
  });

  it('transferências e movimento de dívida não alteram gastos nem receitas', () => {
    fc.assert(
      fc.property(
        fc.array(arbTx, { maxLength: 20 }),
        fc.array(arbTx, { maxLength: 10 }),
        (xs, ys) => {
          const base = build(xs);
          const noise = build(ys).map((t, i) => ({
            ...t,
            id: `n${i}`,
            kind: i % 2 === 0 ? ('transfer' as const) : ('debt_movement' as const),
          }));
          const a = sum('2026-09', base);
          const b = sum('2026-09', [...base, ...noise]);
          expect(b.expensesCents).toBe(a.expensesCents);
          expect(b.incomeCents).toBe(a.incomeCents);
          expect(b.excluded.count).toBe(a.excluded.count + noise.length);
        },
      ),
    );
  });
});

describe('overview e meses', () => {
  it.each([
    ['2026-09', 6, ['2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09']],
    ['2027-02', 4, ['2026-11', '2026-12', '2027-01', '2027-02']],
    ['2026-01', 1, ['2026-01']],
  ])('lastMonths(%s, %i)', (until, n, out) => {
    expect(lastMonths(until, n)).toEqual(out);
  });

  it.each([
    ['2026-00', 6],
    ['2026-9', 6],
    ['2026-09', 0],
    ['2026-09', 1.5],
  ])('lastMonths inválido: %s, %s', (until, n) => {
    expect(() => lastMonths(until, n)).toThrow(RangeError);
  });

  it.each([
    ['2026-09', { year: 2026, month: 9 }],
    ['0001-01', { year: 1, month: 1 }],
  ])('parseMonth(%s)', (m, out) => {
    expect(parseMonth(m)).toEqual(out);
  });

  it('monthOf valida a data', () => {
    expect(monthOf('2028-02-29')).toBe('2028-02');
    expect(() => monthOf('2026-02-30')).toThrow();
  });

  it('série de 6 meses atravessando o ano, com meses vazios', () => {
    const txs = [
      tx('2026-10-15', -1000, 'alimentacao.mercado'),
      tx('2026-12-31', -2000, 'alimentacao.mercado'),
      tx('2027-01-01', 300000, 'receitas.salario'),
      tx('2027-01-02', -100, 'encargos.iof'),
      tx('2027-01-03', -9999, null, { kind: 'transfer' }),
      tx('2027-03-01', -5000, 'alimentacao.mercado'),
    ];
    const o = overview({ until: '2027-02', transactions: txs, categories: CATS });
    expect(o.map((m) => [m.month, m.expensesCents, m.incomeCents, m.feesCents, m.hasData])).toEqual(
      [
        ['2026-09', 0, 0, 0, false],
        ['2026-10', 1000, 0, 0, true],
        ['2026-11', 0, 0, 0, false],
        ['2026-12', 2000, 0, 0, true],
        ['2027-01', 100, 300000, 100, true],
        ['2027-02', 0, 0, 0, false],
      ],
    );
    expect(o[4]?.resultCents).toBe(299900);
  });

  it('overview bate com monthlySummary mês a mês', () => {
    fc.assert(
      fc.property(fc.array(arbTx, { maxLength: 20 }), (xs) => {
        const txs = build(xs).map((t, i) => ({
          ...t,
          date: `2026-${String((i % 3) + 7).padStart(2, '0')}-10`,
        }));
        const o = overview({ until: '2026-09', months: 3, transactions: txs, categories: CATS });
        for (const m of o) {
          const s = monthlySummary({ month: m.month, transactions: txs, categories: CATS });
          expect([m.expensesCents, m.incomeCents, m.feesCents]).toEqual([
            s.expensesCents,
            s.incomeCents,
            s.feesCents,
          ]);
        }
      }),
    );
  });
});
