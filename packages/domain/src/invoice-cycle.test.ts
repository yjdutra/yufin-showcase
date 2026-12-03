import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays, type CivilDate, parseCivilDate } from './civil-date.ts';
import {
  DEFAULT_CARD_CYCLE,
  defaultCardCycleFor,
  type InvoiceCycleConfig,
  invoiceCycleFor,
  invoicePeriodForDue,
} from './invoice-cycle.ts';

const d = (s: string): CivilDate => parseCivilDate(s);
const CAL: InvoiceCycleConfig = { strategy: 'calendarMonth', dueDay: 8 };
const DUE8: InvoiceCycleConfig = { strategy: 'dueMinusDays', dueDay: 8, closingOffsetDays: 7 };
const DUE7: InvoiceCycleConfig = { strategy: 'dueMinusDays', dueDay: 7, closingOffsetDays: 7 };

describe('calendarMonth (vencimento dia 08): fecha no último dia do mês', () => {
  it.each([
    ['2026-01-01', '2026-02-08', '2026-01-01', '2026-01-31'],
    ['2026-01-31', '2026-02-08', '2026-01-01', '2026-01-31'],
    ['2026-02-28', '2026-03-08', '2026-02-01', '2026-02-28'],
    ['2028-02-29', '2028-03-08', '2028-02-01', '2028-02-29'],
    ['2026-03-01', '2026-04-08', '2026-03-01', '2026-03-31'],
    ['2026-09-30', '2026-10-08', '2026-09-01', '2026-09-30'],
    ['2026-12-31', '2027-01-08', '2026-12-01', '2026-12-31'],
  ])('compra em %s → vence %s (%s a %s)', (date, dueDate, periodStart, periodEnd) => {
    expect(invoiceCycleFor(d(date), CAL)).toEqual({ dueDate, periodStart, periodEnd });
  });

  it.each([
    ['2026-03-08', '2026-02-01', '2026-02-28'],
    ['2028-03-08', '2028-02-01', '2028-02-29'],
    ['2027-01-08', '2026-12-01', '2026-12-31'],
    ['2026-10-08', '2026-09-01', '2026-09-30'],
  ])('invoicePeriodForDue(%s) = %s a %s', (due, periodStart, periodEnd) => {
    expect(invoicePeriodForDue(d(due), CAL)).toEqual({ dueDate: due, periodStart, periodEnd });
  });
});

describe('dueMinusDays(7), vencimento dia 07: compra no dia do fechamento vai para a seguinte', () => {
  it.each([
    ['2026-08-30', '2026-09-07'],
    ['2026-08-31', '2026-10-07'], // fechamento da fatura 09-07 = 08-31
    ['2026-02-27', '2026-03-07'],
    ['2026-02-28', '2026-04-07'], // fechamento 02-28
    ['2028-02-28', '2028-03-07'],
    ['2028-02-29', '2028-04-07'], // fechamento 02-29 (bissexto)
    ['2026-11-29', '2026-12-07'],
    ['2026-11-30', '2027-01-07'], // fechamento da fatura 12-07 = 11-30
    ['2026-12-30', '2027-01-07'],
    ['2026-12-31', '2027-02-07'], // virada de ano: fechamento da fatura 2027-01-07 = 12-31
  ])('compra em %s → vence %s', (date, due) => {
    expect(invoiceCycleFor(d(date), DUE7).dueDate).toBe(due);
  });

  it('período da fatura 2026-03-07: 2026-01-31 a 2026-02-27', () => {
    expect(invoicePeriodForDue(d('2026-03-07'), DUE7)).toEqual({
      dueDate: '2026-03-07',
      periodStart: '2026-01-31',
      periodEnd: '2026-02-27',
    });
  });
});

describe('equivalência: dueMinusDays(7) com vencimento 08 ≡ mês civil', () => {
  it('todos os dias de 2026 a 2030', () => {
    for (let day = d('2026-01-01'); day <= '2030-12-31'; day = addDays(day, 1)) {
      expect(invoiceCycleFor(day, DUE8)).toEqual(invoiceCycleFor(day, CAL));
    }
  });

  it('todos os vencimentos de 2026 a 2030', () => {
    for (let y = 2026; y <= 2030; y++) {
      for (let m = 1; m <= 12; m++) {
        const due = d(`${y}-${String(m).padStart(2, '0')}-08`);
        expect(invoicePeriodForDue(due, DUE8)).toEqual(invoicePeriodForDue(due, CAL));
      }
    }
  });
});

describe('propriedades do ciclo (qualquer configuração válida)', () => {
  const config = fc.oneof(
    fc
      .integer({ min: 1, max: 28 })
      .map((dueDay): InvoiceCycleConfig => ({ strategy: 'calendarMonth', dueDay })),
    fc.record({ dueDay: fc.integer({ min: 1, max: 28 }), n: fc.integer({ min: 1, max: 20 }) }).map(
      ({ dueDay, n }): InvoiceCycleConfig => ({
        strategy: 'dueMinusDays',
        dueDay,
        closingOffsetDays: n,
      }),
    ),
  );
  const date = fc.integer({ min: 0, max: 365 * 6 }).map((k) => addDays(d('2026-01-01'), k));

  it('a fatura contém a data, é a fatura do próprio vencimento e os ciclos encostam', () => {
    fc.assert(
      fc.property(config, date, (cfg, day) => {
        const p = invoiceCycleFor(day, cfg);
        expect(p.periodStart <= day && day <= p.periodEnd).toBe(true);
        expect(invoicePeriodForDue(p.dueDate, cfg)).toEqual(p);
        expect(p.periodEnd < p.dueDate).toBe(true);
        const next = invoiceCycleFor(addDays(p.periodEnd, 1), cfg);
        expect(next.periodStart).toBe(addDays(p.periodEnd, 1));
        expect(next.dueDate > p.dueDate).toBe(true);
      }),
      { numRuns: 3000 },
    );
  });
});

describe('configuração inválida', () => {
  it.each<[string, InvoiceCycleConfig]>([
    ['dia 0', { strategy: 'calendarMonth', dueDay: 0 }],
    ['dia 29', { strategy: 'calendarMonth', dueDay: 29 }],
    ['dia fracionário', { strategy: 'calendarMonth', dueDay: 8.5 }],
    ['n = 0', { strategy: 'dueMinusDays', dueDay: 8, closingOffsetDays: 0 }],
    ['n = 21', { strategy: 'dueMinusDays', dueDay: 8, closingOffsetDays: 21 }],
    ['estratégia desconhecida', { strategy: 'outra', dueDay: 8 } as never],
  ])('%s', (_l, cfg) => {
    expect(() => invoiceCycleFor(d('2026-02-01'), cfg)).toThrow(RangeError);
    expect(() => invoicePeriodForDue(d('2026-02-08'), cfg)).toThrow(RangeError);
  });
});

describe('defaultCardCycleFor', () => {
  it.each([
    ['2026-09-08', 8],
    ['2026-09-30', 28],
    ['2026-02-01', 1],
  ])('vencimento %s → calendarMonth dia %d', (due, dueDay) => {
    expect(defaultCardCycleFor(d(due))).toEqual({ strategy: 'calendarMonth', dueDay });
  });

  it('o do Yuri é o DEFAULT_CARD_CYCLE', () => {
    expect(defaultCardCycleFor(d('2026-10-08'))).toEqual(DEFAULT_CARD_CYCLE);
  });
});
