import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CATEGORY_TAXONOMY } from '../categories/taxonomy.ts';
import {
  monthlySummary,
  type SummaryCategory,
  type SummaryTransaction,
} from '../reports/monthly-summary.ts';
import {
  type BudgetLimit,
  type BudgetStatusKind,
  type BudgetTarget,
  budgetSpentBreakdown,
  budgetSpentCents,
  budgetStatus,
  freeWithinBudgetsCents,
  resolveBudgets,
  uncappedSpending,
} from './budgets.ts';
import { compareMonths, monthsBetween, shiftMonth } from './months.ts';

// Todos os valores e nomes são fictícios.

const LAZER: BudgetTarget = { type: 'category', categoryId: 'cat-lazer' };
const MERCEARIA: BudgetTarget = { type: 'merchant', merchantId: 'm-mercearia' };

const limit = (
  id: string,
  amountCents: number,
  monthFrom: string,
  monthTo: string | null,
  target: BudgetTarget = LAZER,
): BudgetLimit => ({ id, target, amountCents, monthFrom, monthTo });

const resolvedId = (limits: BudgetLimit[], month: string) =>
  resolveBudgets(limits, month).map((l) => l.id);

describe('resolveBudgets: vigência', () => {
  it.each([
    ['antes do início', '2026-08', []],
    ['no mês de início', '2026-09', ['a']],
    ['muito depois (aberto)', '2030-01', ['a']],
  ])('linha aberta: %s', (_l, month, ids) => {
    expect(resolvedId([limit('a', 27000, '2026-09', null)], month)).toEqual(ids);
  });

  // "lazer 350 a partir de novembro": fecha a anterior em outubro e cria uma nova.
  const fromNovember = [
    limit('a', 27000, '2026-09', '2026-10'),
    limit('b', 35000, '2026-11', null),
  ];
  it.each([
    ['2026-08', []],
    ['2026-09', ['a']],
    ['2026-10', ['a']],
    ['2026-11', ['b']],
    ['2027-01', ['b']],
  ])('"a partir de novembro" em %s', (month, ids) => {
    expect(resolvedId(fromNovember, month)).toEqual(ids);
  });

  // "só em dezembro": linha de um mês tem precedência sobre a aberta.
  const onlyDecember = [...fromNovember, limit('c', 50000, '2026-12', '2026-12')];
  it.each([
    ['2026-11', ['b']],
    ['2026-12', ['c']],
    ['2027-01', ['b']],
  ])('"só em dezembro" em %s', (month, ids) => {
    expect(resolvedId(onlyDecember, month)).toEqual(ids);
  });

  it.each<[string, BudgetLimit[], string, string]>([
    [
      'duas abertas (anterior não fechada): vale a de início mais recente',
      [limit('velha', 27000, '2026-09', null), limit('nova', 35000, '2026-11', null)],
      '2026-12',
      'nova',
    ],
    [
      'fechada vence aberta mesmo começando antes',
      [limit('fechada', 1, '2026-01', '2026-12'), limit('aberta', 2, '2026-11', null)],
      '2026-11',
      'fechada',
    ],
    [
      'fechada mais curta vence',
      [limit('trimestre', 1, '2026-10', '2026-12'), limit('mes', 2, '2026-11', '2026-11')],
      '2026-11',
      'mes',
    ],
    [
      'mesmo tamanho: início mais recente',
      [limit('x', 1, '2026-10', '2026-11'), limit('y', 2, '2026-11', '2026-12')],
      '2026-11',
      'y',
    ],
    [
      'duplicada: menor id (determinístico)',
      [limit('z', 1, '2026-11', '2026-11'), limit('k', 2, '2026-11', '2026-11')],
      '2026-11',
      'k',
    ],
    ['virada de ano dentro do intervalo', [limit('v', 1, '2026-12', '2027-01')], '2027-01', 'v'],
  ])('sobreposição: %s', (_l, limits, month, id) => {
    expect(resolvedId(limits, month)).toEqual([id]);
  });

  it('um por alvo, na ordem da primeira aparição; alvos de tipos diferentes não se misturam', () => {
    const limits = [
      limit('merc', 20000, '2026-09', null, MERCEARIA),
      limit('laz', 27000, '2026-09', null),
      limit('merc2', 15000, '2026-10', null, MERCEARIA),
      limit('cat-igual-id', 100, '2026-09', null, { type: 'merchant', merchantId: 'cat-lazer' }),
    ];
    expect(resolvedId(limits, '2026-10')).toEqual(['merc2', 'laz', 'cat-igual-id']);
    expect(resolvedId(limits, '2026-09')).toEqual(['merc', 'laz', 'cat-igual-id']);
  });

  it('teto zero é válido', () => {
    expect(resolvedId([limit('zero', 0, '2026-09', null)], '2026-09')).toEqual(['zero']);
  });

  it.each<[string, BudgetLimit]>([
    ['mês inválido', limit('a', 1, '2026-13', null)],
    ['monthTo antes de monthFrom', limit('a', 1, '2026-10', '2026-09')],
    ['valor negativo', limit('a', -1, '2026-10', null)],
    ['valor não inteiro', limit('a', 1.5, '2026-10', null)],
  ])('inválido: %s', (_l, l) => {
    expect(() => resolveBudgets([l], '2026-10')).toThrow(RangeError);
  });

  it('propriedade: o escolhido vale no mês e nenhuma outra candidata do alvo o vence', () => {
    const arbLimit = fc
      .record({
        id: fc.string({ minLength: 1, maxLength: 3 }),
        from: fc.integer({ min: 0, max: 24 }),
        len: fc.option(fc.integer({ min: 1, max: 12 }), { nil: null }),
        merchant: fc.boolean(),
      })
      .map(
        ({ id, from, len, merchant }): BudgetLimit =>
          limit(
            id,
            1000,
            shiftMonth('2026-01', from),
            len === null ? null : shiftMonth('2026-01', from + len - 1),
            merchant ? MERCEARIA : LAZER,
          ),
      );
    fc.assert(
      fc.property(
        fc.array(arbLimit, { maxLength: 12 }),
        fc.integer({ min: 0, max: 36 }),
        (ls, k) => {
          const month = shiftMonth('2026-01', k);
          const out = resolveBudgets(ls, month);
          const covers = (l: BudgetLimit) =>
            compareMonths(l.monthFrom, month) <= 0 &&
            (l.monthTo === null || compareMonths(month, l.monthTo) <= 0);
          const targets = new Set(out.map((l) => l.target.type));
          expect(targets.size).toBe(out.length);
          // referência: (duração asc, aberto = ∞; início desc; id asc)
          const rank = (l: BudgetLimit): [number, number, string] => [
            l.monthTo === null ? Infinity : monthsBetween(l.monthFrom, l.monthTo) + 1,
            -monthsBetween('2026-01', l.monthFrom),
            l.id,
          ];
          const better = (a: BudgetLimit, b: BudgetLimit) => {
            const [a0, a1, a2] = rank(a);
            const [b0, b1, b2] = rank(b);
            return a0 !== b0 ? a0 < b0 : a1 !== b1 ? a1 < b1 : a2 < b2;
          };
          for (const chosen of out) {
            expect(covers(chosen)).toBe(true);
            const rivals = ls.filter((l) => l.target.type === chosen.target.type && covers(l));
            for (const r of rivals) expect(better(r, chosen)).toBe(false);
          }
          for (const type of ['category', 'merchant'] as const) {
            const any = ls.some((l) => l.target.type === type && covers(l));
            expect(out.some((l) => l.target.type === type)).toBe(any);
          }
        },
      ),
    );
  });
});

describe('budgetStatus: mês corrente (setembro/2026 tem 30 dias)', () => {
  const L = 30000; // teto fictício de R$ 300,00
  it.each<[string, string, number, BudgetStatusKind, number]>([
    // [caso, hoje, gasto, status, esperado]
    ['dia 1, nada gasto', '2026-09-01', 0, 'ok', 1000],
    ['dia 1, acima do ritmo mas antes do dia 5', '2026-09-01', 5000, 'ok', 1000],
    ['dia 1, 79,99%', '2026-09-01', 23999, 'ok', 1000],
    ['dia 1, exatamente 80%', '2026-09-01', 24000, 'attention', 1000],
    ['dia 1, exatamente 100%', '2026-09-01', 30000, 'over', 1000],
    ['dia 4, bem acima do ritmo (carência)', '2026-09-04', 10000, 'ok', 4000],
    ['dia 5, acima do ritmo por 5% do teto', '2026-09-05', 6500, 'attention', 5000],
    ['dia 5, acima do ritmo por menos de 5%', '2026-09-05', 6499, 'ok', 5000],
    ['dia 15, no ritmo', '2026-09-15', 15000, 'ok', 15000],
    ['dia 15, 5% acima do ritmo', '2026-09-15', 16500, 'attention', 15000],
    ['último dia, 79%', '2026-09-30', 23700, 'ok', 30000],
    ['último dia, 99,99%', '2026-09-30', 29999, 'attention', 30000],
    ['último dia, exatamente 100%', '2026-09-30', 30000, 'over', 30000],
    ['último dia, estourou', '2026-09-30', 30001, 'over', 30000],
    ['estorno maior que as compras', '2026-09-20', -500, 'ok', 20000],
  ])('%s', (_l, today, spent, status, expected) => {
    const r = budgetStatus({ limitCents: L, spentCents: spent, month: '2026-09', today });
    expect(r.status).toBe(status);
    expect(r.expectedCents).toBe(expected);
    expect(r.remainingCents).toBe(L - spent);
    expect(r.daysInMonth).toBe(30);
    expect(r.reason.length).toBeGreaterThan(0);
  });

  it('usedRatio', () => {
    const at = (spent: number) =>
      budgetStatus({ limitCents: L, spentCents: spent, month: '2026-09', today: '2026-09-10' })
        .usedRatio;
    expect(at(0)).toBe(0);
    expect(at(-100)).toBe(0);
    expect(at(24000)).toBeCloseTo(0.8, 10);
    expect(at(45000)).toBeCloseTo(1.5, 10);
  });

  it.each<[string, number, BudgetStatusKind, number]>([
    ['teto zero sem gasto', 0, 'ok', 0],
    ['teto zero com gasto', 1, 'over', 1],
    ['teto zero com estorno', -100, 'ok', 0],
  ])('%s', (_l, spent, status, ratio) => {
    const r = budgetStatus({
      limitCents: 0,
      spentCents: spent,
      month: '2026-09',
      today: '2026-09-10',
    });
    expect(r.status).toBe(status);
    expect(r.usedRatio).toBe(ratio);
    expect(r.expectedCents).toBe(0);
  });

  it.each([
    // teto, hoje, esperado: arredonda ao centavo mais próximo, meio para cima
    [100, '2026-09-01', 3], // 3,33
    [50, '2026-09-01', 2], // 1,67
    [15, '2026-09-01', 1], // 0,5 → 1
    [27000, '2026-02-28', 27000], // último dia de fevereiro
    [27000, '2028-02-29', 27000], // bissexto
    [27000, '2028-02-28', 26069], // 27000·28/29 = 26068,97
    [31000, '2026-10-31', 31000],
    [31000, '2026-10-01', 1000],
  ])('ritmo: teto %i em %s → %i', (lim, today, expected) => {
    const month = today.slice(0, 7);
    expect(budgetStatus({ limitCents: lim, spentCents: 0, month, today }).expectedCents).toBe(
      expected,
    );
  });

  it('limiares configuráveis', () => {
    const base = { limitCents: L, month: '2026-09', today: '2026-09-30' };
    expect(budgetStatus({ ...base, spentCents: 25500 }).status).toBe('attention');
    expect(
      budgetStatus({ ...base, spentCents: 25500, thresholds: { attentionPercent: 90 } }).status,
    ).toBe('ok');
    const early = { limitCents: L, month: '2026-09', today: '2026-09-02', spentCents: 3000 };
    expect(budgetStatus(early).status).toBe('ok');
    expect(
      budgetStatus({ ...early, thresholds: { paceFromDay: 1, paceTolerancePercent: 0 } }).status,
    ).toBe('attention');
  });
});

describe('budgetStatus: mês fechado e futuro', () => {
  it.each<[string, string, string, number, BudgetStatusKind]>([
    ['mês passado no limite exato', '2026-08', '2026-09-10', 30000, 'achieved'],
    ['mês passado abaixo', '2026-08', '2026-09-01', 100, 'achieved'],
    ['mês passado estourado', '2026-08', '2026-09-01', 30001, 'over'],
    ['virada de ano', '2026-12', '2027-01-01', 30001, 'over'],
    ['mês futuro', '2026-10', '2026-09-30', 0, 'upcoming'],
    ['mês futuro com parcela já datada', '2027-01', '2026-12-31', 40000, 'upcoming'],
  ])('%s', (_l, month, today, spent, status) => {
    const r = budgetStatus({ limitCents: 30000, spentCents: spent, month, today });
    expect(r.status).toBe(status);
    if (status === 'upcoming') {
      expect(r.expectedCents).toBe(0);
      expect(r.elapsedDays).toBe(0);
    } else {
      expect(r.expectedCents).toBe(30000);
      expect(r.elapsedDays).toBe(r.daysInMonth);
    }
  });

  it.each([
    [{ limitCents: -1, spentCents: 0, month: '2026-09', today: '2026-09-01' }],
    [{ limitCents: 1.5, spentCents: 0, month: '2026-09', today: '2026-09-01' }],
    [{ limitCents: 1, spentCents: 0.5, month: '2026-09', today: '2026-09-01' }],
    [{ limitCents: 1, spentCents: 0, month: '2026-9', today: '2026-09-01' }],
    [{ limitCents: 1, spentCents: 0, month: '2026-09', today: '2026-09-31' }],
  ])('entrada inválida lança', (input) => {
    expect(() => budgetStatus(input)).toThrow(RangeError);
  });
});

describe('budgetStatus: propriedades', () => {
  const arb = fc.record({
    limit: fc.integer({ min: 0, max: 10_000_000 }),
    spent: fc.integer({ min: -1_000_000, max: 20_000_000 }),
    day: fc.integer({ min: 1, max: 31 }),
  });
  it('mês corrente: esperado cresce com o dia, vai de ~teto/dias a teto; over ⇔ gasto ≥ teto > 0 ou teto 0 com gasto', () => {
    fc.assert(
      fc.property(arb, ({ limit: lim, spent, day }) => {
        const today = `2026-10-${String(day).padStart(2, '0')}`;
        const r = budgetStatus({ limitCents: lim, spentCents: spent, month: '2026-10', today });
        expect(Number.isSafeInteger(r.expectedCents)).toBe(true);
        expect(r.expectedCents).toBeGreaterThanOrEqual(0);
        expect(r.expectedCents).toBeLessThanOrEqual(lim);
        if (day === 31) expect(r.expectedCents).toBe(lim);
        if (day > 1) {
          const prev = budgetStatus({
            limitCents: lim,
            spentCents: spent,
            month: '2026-10',
            today: `2026-10-${String(day - 1).padStart(2, '0')}`,
          });
          expect(r.expectedCents).toBeGreaterThanOrEqual(prev.expectedCents);
        }
        expect(r.status === 'over').toBe(spent > 0 && spent >= lim);
        if (r.status === 'ok') expect(spent * 100).toBeLessThan(Math.max(1, lim * 80));
        expect(['ok', 'attention', 'over']).toContain(r.status);
      }),
    );
  });
});

// --- gasto do alvo a partir do resumo mensal --------------------------------------------------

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
  description: 'Loja Exemplo',
  accountKind: 'credit_card',
  ...extra,
});

describe('budgetSpentCents', () => {
  const mercearia = { id: 'm-mercearia', name: 'Mercearia Exemplo' };
  const txs = [
    tx('2026-09-02', -4000, 'alimentacao.mercado', { merchant: mercearia }),
    tx('2026-09-03', -6000, 'alimentacao.restaurantes'),
    tx('2026-09-04', -1500, 'alimentacao'), // lançamento direto no pai
    tx('2026-09-05', 1000, 'alimentacao.mercado', { merchant: mercearia, lineClass: 'refund' }),
    tx('2026-09-05', -300, 'encargos.iof_internacional', { merchant: mercearia }), // encargo
    tx('2026-09-06', -2000, null, { merchant: mercearia }), // sem categoria ainda
    // transferência e Caixinha não contam
    tx('2026-09-07', -50000, null, { kind: 'transfer', lineClass: 'invoice_payment' }),
    tx('2026-09-08', -20000, null, {
      kind: 'transfer',
      lineClass: 'reserve',
      accountKind: 'checking',
      merchant: mercearia,
    }),
    tx('2026-09-09', -9000, 'transferencia.reserva', { accountKind: 'checking' }),
    // outro mês
    tx('2026-10-01', -7000, 'alimentacao.mercado', { merchant: mercearia }),
  ];
  const s = monthlySummary({ month: '2026-09', transactions: txs, categories: CATS });

  it.each<[string, BudgetTarget, number]>([
    [
      'categoria pai soma as filhas e o direto',
      { type: 'category', categoryId: 'alimentacao' },
      10500,
    ],
    [
      'categoria filha, estorno abate',
      { type: 'category', categoryId: 'alimentacao.mercado' },
      3000,
    ],
    ['categoria sem movimento', { type: 'category', categoryId: 'moradia' }, 0],
    ['entidade: compras − estorno, sem encargo, sem Caixinha', MERCEARIA, 5000],
    ['entidade sem movimento', { type: 'merchant', merchantId: 'm-outra' }, 0],
  ])('%s', (_l, target, cents) => {
    expect(budgetSpentCents(s, target)).toBe(cents);
  });
});

// --- etapa 06: quanto ainda posso gastar -----------------------------------------------------

describe('budgetStatus: por dia e dias restantes', () => {
  const L = 30000; // teto fictício de R$ 300,00
  it.each<[string, string, string, number, number, number | null]>([
    // [caso, mês, hoje, gasto, diasRestantes, porDia]
    ['dia 1 (30 dias)', '2026-09', '2026-09-01', 0, 30, 1000],
    ['dia 1 (31 dias), arredonda para baixo', '2026-10', '2026-10-01', 0, 31, 967], // 967,74
    ['dia 12 de 31', '2026-10', '2026-10-12', 12000, 20, 900],
    ['último dia: todo o disponível', '2026-09', '2026-09-30', 29999, 1, 1],
    ['último dia de fevereiro', '2026-02', '2026-02-28', 10000, 1, 20000],
    ['fevereiro bissexto, dia 1', '2028-02', '2028-02-01', 0, 29, 1034], // 1034,48
    ['disponível menor que os dias: 0 por dia', '2026-09', '2026-09-01', 29990, 30, 0],
    ['estorno maior que as compras', '2026-09', '2026-09-21', -1000, 10, 3100],
    ['no teto: sem por dia', '2026-09', '2026-09-15', 30000, 16, null],
    ['estourou: sem por dia', '2026-09', '2026-09-15', 30001, 16, null],
    ['mês fechado: sem por dia', '2026-08', '2026-09-10', 100, 0, null],
    ['virada de ano, mês fechado', '2026-12', '2027-01-01', 0, 0, null],
    ['mês futuro: dias do mês, sem por dia', '2026-10', '2026-09-30', 0, 31, null],
  ])('%s', (_l, month, today, spent, daysLeft, perDay) => {
    const r = budgetStatus({ limitCents: L, spentCents: spent, month, today });
    expect(r.daysLeft).toBe(daysLeft);
    expect(r.perDayCents).toBe(perDay);
  });

  it('teto zero: sem por dia', () => {
    const r = budgetStatus({ limitCents: 0, spentCents: 0, month: '2026-09', today: '2026-09-10' });
    expect(r.perDayCents).toBeNull();
  });

  it('reason menciona o por dia', () => {
    const r = budgetStatus({ limitCents: L, spentCents: 0, month: '2026-09', today: '2026-09-21' });
    expect(r.reason).toContain('R$ 30,00 por dia nos 10 dias');
    const last = budgetStatus({
      limitCents: L,
      spentCents: 0,
      month: '2026-09',
      today: '2026-09-30',
    });
    expect(last.reason).toContain('último dia');
  });

  it('propriedade: por dia × dias restantes ≤ disponível < (por dia + 1) × dias restantes', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000 }),
        fc.integer({ min: -1_000_000, max: 20_000_000 }),
        fc.integer({ min: 1, max: 31 }),
        (lim, spent, day) => {
          const today = `2026-10-${String(day).padStart(2, '0')}`;
          const r = budgetStatus({ limitCents: lim, spentCents: spent, month: '2026-10', today });
          expect(r.daysLeft).toBe(32 - day);
          const rem = lim - spent;
          if (rem <= 0) {
            expect(r.perDayCents).toBeNull();
          } else {
            const p = r.perDayCents as number;
            expect(Number.isSafeInteger(p)).toBe(true);
            expect(p * r.daysLeft).toBeLessThanOrEqual(rem);
            expect((p + 1) * r.daysLeft).toBeGreaterThan(rem);
          }
        },
      ),
    );
  });
});

describe('budgetSpentBreakdown: parcelas antigas × compras novas', () => {
  const loja = { id: 'm-loja', name: 'Loja Exemplo' };
  const inst = (number: number, count: number) => ({ installment: { number, count } });
  const s = monthlySummary({
    month: '2026-10',
    categories: CATS,
    transactions: [
      tx('2026-10-01', -8000, 'compras.roupas', { merchant: loja, ...inst(2, 5) }),
      tx('2026-10-01', -4000, 'compras.eletronicos', inst(7, 10)),
      tx('2026-10-03', -2500, 'compras.roupas', { merchant: loja, ...inst(1, 3) }),
      tx('2026-10-04', -500, 'compras.casa'),
      tx('2026-10-05', -1000, 'compras'), // direto no pai, à vista
      tx('2026-10-06', 300, 'compras.casa', { lineClass: 'refund' }),
      tx('2026-10-07', -6000, null, { kind: 'transfer', lineClass: 'pix_credit', ...inst(2, 3) }),
    ],
  });

  it.each<[string, BudgetTarget, number, number, number]>([
    ['pai soma as filhas', { type: 'category', categoryId: 'compras' }, 15700, 12000, 3700],
    ['filha com 1/N e k/N', { type: 'category', categoryId: 'compras.roupas' }, 10500, 8000, 2500],
    [
      'filha só parcela antiga',
      { type: 'category', categoryId: 'compras.eletronicos' },
      4000,
      4000,
      0,
    ],
    ['filha com estorno', { type: 'category', categoryId: 'compras.casa' }, 200, 0, 200],
    ['entidade', { type: 'merchant', merchantId: 'm-loja' }, 10500, 8000, 2500],
    ['sem movimento', { type: 'category', categoryId: 'lazer' }, 0, 0, 0],
  ])('%s', (_l, target, spent, committed, fresh) => {
    const b = budgetSpentBreakdown(s, target);
    expect(b).toEqual({ spentCents: spent, committedCents: committed, newSpentCents: fresh });
    expect(b.spentCents).toBe(budgetSpentCents(s, target));
  });
});

describe('freeWithinBudgetsCents', () => {
  const cat = (categoryId: string): BudgetTarget => ({ type: 'category', categoryId });
  const item = (target: BudgetTarget, remainingCents: number) => ({ target, remainingCents });

  it.each<[string, { target: BudgetTarget; remainingCents: number }[], number]>([
    ['sem metas', [], 0],
    [
      'soma os disponíveis positivos',
      [item(cat('lazer'), 18000), item(cat('compras'), 5000)],
      23000,
    ],
    [
      'estourada e no teto não abatem',
      [item(cat('lazer'), 18000), item(cat('compras'), -2000), item(cat('saude'), 0)],
      18000,
    ],
    [
      'meta de entidade não entra',
      [item(cat('lazer'), 18000), item({ type: 'merchant', merchantId: 'm-loja' }, 9000)],
      18000,
    ],
    [
      'pai e filha: conta só o pai',
      [item(cat('alimentacao'), 20000), item(cat('alimentacao.restaurantes'), 7000)],
      20000,
    ],
    [
      'pai estourado e filha com folga: a filha não entra',
      [item(cat('alimentacao.restaurantes'), 7000), item(cat('alimentacao'), -1000)],
      0,
    ],
    [
      'duas filhas sem teto no pai: somam',
      [item(cat('alimentacao.mercado'), 10000), item(cat('alimentacao.restaurantes'), 7000)],
      17000,
    ],
    ['alvo repetido: vale o primeiro', [item(cat('lazer'), 100), item(cat('lazer'), 900)], 100],
  ])('%s', (_l, items, free) => {
    expect(freeWithinBudgetsCents(items, CATS)).toBe(free);
  });

  it('disponível inválido lança', () => {
    expect(() => freeWithinBudgetsCents([item(cat('lazer'), 1.5)], CATS)).toThrow(RangeError);
  });
});

describe('uncappedSpending', () => {
  const s = monthlySummary({
    month: '2026-10',
    categories: CATS,
    transactions: [
      tx('2026-10-01', -120000, 'moradia.aluguel'),
      tx('2026-10-02', -60000, 'alimentacao.mercado'),
      tx('2026-10-02', -5000, 'alimentacao.mercado'),
      tx('2026-10-03', -9000, 'alimentacao.restaurantes'),
      tx('2026-10-04', -8000, 'saude.farmacia'),
      tx('2026-10-05', -4000, 'lazer.eventos'),
      tx('2026-10-06', -3000, 'lazer'), // direto no pai
      tx('2026-10-07', -2000, 'cuidados'), // direto num pai
      tx('2026-10-08', -1000, 'compras.roupas'),
      tx('2026-10-08', 1500, 'compras.roupas', { lineClass: 'refund' }), // líquido negativo
      tx('2026-10-09', -700, 'encargos.iof_internacional'), // encargo: fora
      tx('2026-10-10', -500, null), // sem categoria: fora
      tx('2026-10-11', -50000, null, { kind: 'transfer', lineClass: 'invoice_payment' }),
      tx('2026-10-12', -9000, 'transferencia.reserva', { accountKind: 'checking' }),
      tx('2026-10-13', -30000, null, { kind: 'debt_movement', lineClass: 'invoice_installment' }),
    ],
  });
  const cap = (categoryId: string) => ({ target: { type: 'category', categoryId } as const });
  const ids = (budgets: { target: BudgetTarget }[]) =>
    uncappedSpending(s, budgets).map((u) => [u.categoryId, u.cents, u.count]);

  it('sem tetos: todas as filhas de despesa com gasto, em ordem decrescente', () => {
    expect(ids([])).toEqual([
      ['moradia.aluguel', 120000, 1],
      ['alimentacao.mercado', 65000, 2],
      ['alimentacao.restaurantes', 9000, 1],
      ['saude.farmacia', 8000, 1],
      ['lazer.eventos', 4000, 1],
      ['lazer', 3000, 1],
      ['cuidados', 2000, 1],
    ]);
  });

  it('teto no pai cobre as filhas e o direto; teto na filha cobre só ela', () => {
    expect(ids([cap('lazer'), cap('alimentacao.mercado')])).toEqual([
      ['moradia.aluguel', 120000, 1],
      ['alimentacao.restaurantes', 9000, 1],
      ['saude.farmacia', 8000, 1],
      ['cuidados', 2000, 1],
    ]);
  });

  it('teto numa filha não cobre o direto no pai nem as irmãs', () => {
    expect(ids([cap('lazer.eventos')]).map(([id]) => id)).toContain('lazer');
  });

  it('teto de entidade não cobre categoria', () => {
    expect(ids([{ target: { type: 'merchant', merchantId: 'moradia.aluguel' } }])).toHaveLength(7);
  });
});
