import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { reserveFlowCents, type SavingsFlow, savingsProgress } from './savings.ts';

// Valores fictícios.
const MILESTONES = [
  { cents: 800_000, label: 'Reserva completa' },
  { cents: 120_000, label: 'Marco A' },
  { cents: 250_000, label: 'Marco B' },
  { cents: 400_000, label: 'Marco C' },
];
const TARGET = 800_000;

const f = (date: string, cents: number): SavingsFlow => ({ date, cents });

const run = (
  snapshot: { date: string; cents: number } | null,
  flows: SavingsFlow[],
  today = '2026-10-15',
  extra: { targetCents?: number; milestones?: typeof MILESTONES } = {},
) =>
  savingsProgress({
    snapshot,
    flows,
    targetCents: extra.targetCents ?? TARGET,
    milestones: extra.milestones ?? MILESTONES,
    today,
  });

describe('savingsProgress: saldo', () => {
  const flows = [
    f('2026-09-01', 10_000), // antes do snapshot
    f('2026-09-20', 5_000), // mesmo dia do snapshot: já está nele
    f('2026-09-21', 20_000), // depois
    f('2026-10-02', -3_000), // resgate depois
    f('2026-10-20', 99_999), // depois de hoje: ignorado
  ];
  it.each<[string, { date: string; cents: number } | null, number]>([
    ['com snapshot: só fluxos depois da data', { date: '2026-09-20', cents: 100_000 }, 117_000],
    ['snapshot de hoje: nenhum fluxo soma', { date: '2026-10-15', cents: 100_000 }, 100_000],
    ['snapshot antigo: todos até hoje somam', { date: '2026-01-01', cents: 0 }, 32_000],
    ['sem snapshot: soma de todos os fluxos até hoje', null, 32_000],
  ])('%s', (_l, snap, balance) => {
    expect(run(snap, flows).balanceCents).toBe(balance);
  });

  it('sem fluxos e sem snapshot: zero', () => {
    const r = run(null, []);
    expect(r).toMatchObject({ balanceCents: 0, ratio: 0, missingCents: TARGET, reached: [] });
    expect(r.next).toEqual({
      cents: 120_000,
      label: 'Marco A',
      missingCents: 120_000,
      etaMonth: null,
    });
  });

  it('resgates maiores que o guardado (sem snapshot) dão saldo negativo e ratio 0', () => {
    const r = run(null, [f('2026-10-01', -5_000)]);
    expect(r.balanceCents).toBe(-5_000);
    expect(r.ratio).toBe(0);
    expect(r.next?.missingCents).toBe(125_000);
  });
});

describe('savingsProgress: marcos', () => {
  it.each<[number, string[], string | null, number | null]>([
    [0, [], 'Marco A', 120_000],
    [119_999, [], 'Marco A', 1],
    [120_000, ['Marco A'], 'Marco B', 130_000],
    [300_000, ['Marco A', 'Marco B'], 'Marco C', 100_000],
    [400_000, ['Marco A', 'Marco B', 'Marco C'], 'Reserva completa', 400_000],
    [800_000, ['Marco A', 'Marco B', 'Marco C', 'Reserva completa'], null, null],
    [1_000_000, ['Marco A', 'Marco B', 'Marco C', 'Reserva completa'], null, null],
  ])('saldo %i', (balance, reached, nextLabel, missing) => {
    const r = run({ date: '2026-10-15', cents: balance }, []);
    expect(r.reached.map((m) => m.label)).toEqual(reached);
    expect(r.next?.label ?? null).toBe(nextLabel);
    expect(r.next?.missingCents ?? null).toBe(missing);
    expect(r.ratio).toBeCloseTo(balance / TARGET, 12);
    expect(r.missingCents).toBe(Math.max(0, TARGET - balance));
  });

  it('sem marcos: next null', () => {
    expect(run(null, [], '2026-10-15', { milestones: [] }).next).toBeNull();
  });
});

describe('savingsProgress: média e previsão', () => {
  it.each<[string, SavingsFlow[], string, number, string[]]>([
    [
      '3 meses fechados (corrente fora)',
      [
        f('2026-06-30', 90_000), // fora da janela
        f('2026-07-01', 30_000),
        f('2026-08-15', 30_000),
        f('2026-09-30', 30_000),
        f('2026-10-01', 90_000), // mês corrente: fora da média
      ],
      '2026-10-15',
      30_000,
      ['2026-07', '2026-08', '2026-09'],
    ],
    [
      'resgate abate; arredonda ao centavo',
      [f('2026-08-01', 10_000), f('2026-09-01', -1_000), f('2026-09-02', 1)],
      '2026-10-01',
      3_000, // 9001/3 = 3000,33
      ['2026-07', '2026-08', '2026-09'],
    ],
    [
      'virada de ano',
      [f('2026-11-10', 3_000), f('2026-12-31', 3_001), f('2027-01-31', 3_000)],
      '2027-02-01',
      3_000, // 9001/3
      ['2026-11', '2026-12', '2027-01'],
    ],
    [
      '0,67 centavo arredonda para 1',
      [f('2026-09-01', 2)],
      '2026-10-01',
      1,
      ['2026-07', '2026-08', '2026-09'],
    ],
    ['média negativa', [f('2026-09-01', -2)], '2026-10-01', -1, ['2026-07', '2026-08', '2026-09']],
  ])('%s', (_l, flows, today, avg, months) => {
    const r = run(null, flows, today);
    expect(r.monthlyAverageCents).toBe(avg);
    expect(r.averageMonths).toEqual(months);
  });

  it('média conta fluxos de antes do snapshot (mede o hábito)', () => {
    const r = run({ date: '2026-09-30', cents: 500_000 }, [f('2026-08-01', 60_000)], '2026-10-01');
    expect(r.balanceCents).toBe(500_000);
    expect(r.monthlyAverageCents).toBe(20_000);
  });

  it.each<[string, number, SavingsFlow[], string, string | null]>([
    ['média zero: sem previsão', 0, [], '2026-10-15', null],
    ['média negativa: sem previsão', 0, [f('2026-09-01', -3_000)], '2026-10-15', null],
    // faltam 600.000, média 200.000 → 3 meses a partir de outubro
    ['divisão exata', 200_000, [f('2026-09-01', 600_000)], '2026-10-15', '2027-01'],
    // faltam 600.000, média 199.999 → 3,00002 → 4 meses
    ['arredonda para cima', 200_000, [f('2026-09-01', 599_997)], '2026-10-15', '2027-02'],
    ['meta já atingida: mês corrente', 800_000, [], '2026-10-15', '2026-10'],
    // faltam 799.999 com média 1 centavo → mais de 600 meses
    ['longe demais: sem previsão', 1, [f('2026-09-01', 3)], '2026-10-15', null],
  ])('%s', (_l, balance, flows, today, eta) => {
    const r = run({ date: today, cents: balance }, flows, today);
    expect(r.etaMonth).toBe(eta);
    expect(r.explanation.length).toBeGreaterThanOrEqual(3);
  });
});

describe('savingsProgress: previsão do próximo marco', () => {
  it.each<[string, number, SavingsFlow[], string | null, string | null]>([
    // saldo 0, média 0 → sem previsão
    ['média zero: sem previsão', 0, [], 'Marco A', null],
    ['média negativa: sem previsão', 0, [f('2026-09-01', -3_000)], 'Marco A', null],
    // marco A faltam 120.000, média 40.000 → 3 meses a partir de outubro
    ['divisão exata', 0, [f('2026-09-01', 120_000)], 'Marco A', '2027-01'],
    // marco A faltam 120.000, média 39.999 → 3,00002 → 4 meses
    ['arredonda para cima', 0, [f('2026-09-01', 119_997)], 'Marco A', '2027-02'],
    // saldo 119.999: falta 1 centavo, média 1 → 1 mês
    ['falta 1 centavo: mês seguinte', 119_999, [f('2026-09-01', 3)], 'Marco A', '2026-11'],
    // saldo 300.000: Marco C faltam 100.000, média 100.000 → 1 mês (meta: 5 meses)
    ['marco intermediário', 300_000, [f('2026-08-01', 300_000)], 'Marco C', '2026-11'],
    // Marco A faltam 120.000 com média 1 centavo → mais de 600 meses
    ['longe demais: sem previsão', 0, [f('2026-09-01', 3)], 'Marco A', null],
    ['meta atingida: sem próximo marco', 800_000, [f('2026-09-01', 3)], null, null],
  ])('%s', (_l, balance, flows, nextLabel, eta) => {
    const today = '2026-10-15';
    const r = run({ date: today, cents: balance }, flows, today);
    expect(r.next?.label ?? null).toBe(nextLabel);
    expect(r.next?.etaMonth ?? null).toBe(eta);
  });

  it('marco antes da meta: previsão do marco ≤ previsão da meta', () => {
    const r = run({ date: '2026-10-15', cents: 300_000 }, [f('2026-08-01', 300_000)]);
    expect(r.next?.etaMonth).toBe('2026-11');
    expect(r.etaMonth).toBe('2027-03'); // faltam 500.000 ÷ 100.000 = 5 meses
  });
});

describe('savingsProgress: validação e sinal', () => {
  it.each([
    ['data inválida no fluxo', { flows: [f('2026-02-30', 1)] }],
    ['centavos não inteiros', { flows: [f('2026-02-01', 1.5)] }],
    ['meta negativa', { targetCents: -1 }],
    ['marco negativo', { milestones: [{ cents: -1, label: 'x' }] }],
    ['hoje inválido', { today: '2026-13-01' }],
    ['snapshot inválido', { snapshot: { date: '2026-01-01', cents: 0.1 } }],
  ])('%s lança', (_l, over) => {
    expect(() =>
      savingsProgress({
        snapshot: null,
        flows: [],
        targetCents: TARGET,
        milestones: [],
        today: '2026-10-01',
        ...over,
      }),
    ).toThrow(RangeError);
  });

  it('meta zero: ratio 1 e já atingida', () => {
    const r = run(null, [], '2026-10-01', { targetCents: 0 });
    expect(r.ratio).toBe(1);
    expect(r.etaMonth).toBe('2026-10');
  });

  it.each([
    [-15_000, 15_000], // saiu da conta = guardou
    [15_000, -15_000], // entrou na conta = resgatou
    [0, 0],
  ])('reserveFlowCents(%i) = %i', (account, flow) => {
    expect(Object.is(reserveFlowCents(account), flow)).toBe(true);
  });

  it('propriedade: saldo = snapshot + fluxos depois; marcos alcançados + próximo particionam', () => {
    const arbFlow = fc
      .record({
        day: fc.integer({ min: 1, max: 60 }),
        cents: fc.integer({ min: -50_000, max: 50_000 }),
      })
      .map(({ day, cents }) =>
        f(
          day <= 30
            ? `2026-09-${String(day).padStart(2, '0')}`
            : `2026-10-${String(day - 30).padStart(2, '0')}`,
          cents,
        ),
      );
    fc.assert(
      fc.property(
        fc.array(arbFlow, { maxLength: 30 }),
        fc.option(fc.integer({ min: 1, max: 30 }), { nil: null }),
        fc.integer({ min: 0, max: 2_000_000 }),
        (flows, snapDay, snapCents) => {
          const today = '2026-10-30';
          const snap =
            snapDay === null
              ? null
              : { date: `2026-09-${String(snapDay).padStart(2, '0')}`, cents: snapCents };
          const r = run(snap, flows, today);
          const after = flows.filter((x) => x.date <= today && (!snap || x.date > snap.date));
          expect(r.balanceCents).toBe((snap?.cents ?? 0) + after.reduce((a, x) => a + x.cents, 0));
          expect(r.reached.length + (r.next ? 1 : 0)).toBeLessThanOrEqual(MILESTONES.length);
          for (const m of r.reached) expect(m.cents).toBeLessThanOrEqual(r.balanceCents);
          if (r.next) expect(r.next.cents).toBeGreaterThan(r.balanceCents);
          if (r.etaMonth !== null && r.missingCents > 0)
            expect(r.monthlyAverageCents).toBeGreaterThan(0);
          // o próximo marco nunca é previsto depois da meta (falta menor, mesma média)
          if (r.next?.etaMonth && r.etaMonth && r.missingCents > 0)
            expect(r.next.etaMonth <= r.etaMonth).toBe(true);
          if (r.next?.etaMonth) expect(r.monthlyAverageCents).toBeGreaterThan(0);
        },
      ),
    );
  });
});
