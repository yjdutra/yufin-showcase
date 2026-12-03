import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareMonths, daysInMonthOf, monthsBetween, shiftMonth } from './months.ts';

describe('meses', () => {
  it.each([
    ['2026-10', 1, '2026-11'],
    ['2026-12', 1, '2027-01'],
    ['2027-01', -1, '2026-12'],
    ['2026-10', 0, '2026-10'],
    ['2026-10', 27, '2029-01'],
    ['2026-03', -15, '2024-12'],
  ])('shiftMonth(%s, %i) = %s', (m, n, out) => {
    expect(shiftMonth(m, n)).toBe(out);
  });

  it.each([
    ['2026-02', 28],
    ['2028-02', 29],
    ['2100-02', 28],
    ['2000-02', 29],
    ['2026-04', 30],
    ['2026-12', 31],
  ])('daysInMonthOf(%s) = %i', (m, d) => {
    expect(daysInMonthOf(m)).toBe(d);
  });

  it.each([
    ['2026-13', 1],
    ['2026-1', 1],
    ['2026-10', 1.5],
    ['9999-12', 1],
    ['0001-01', -1],
  ])('shiftMonth inválido: %s, %s', (m, n) => {
    expect(() => shiftMonth(m, n)).toThrow(RangeError);
  });

  it('compareMonths e monthsBetween', () => {
    expect(compareMonths('2026-09', '2026-10')).toBe(-1);
    expect(compareMonths('2027-01', '2026-12')).toBe(1);
    expect(compareMonths('2026-10', '2026-10')).toBe(0);
    expect(monthsBetween('2026-11', '2027-02')).toBe(3);
    expect(monthsBetween('2027-02', '2026-11')).toBe(-3);
  });

  it('propriedade: shiftMonth ida e volta; monthsBetween inverte shiftMonth', () => {
    const arbMonth = fc
      .record({ y: fc.integer({ min: 1900, max: 2200 }), m: fc.integer({ min: 1, max: 12 }) })
      .map(({ y, m }) => `${y}-${String(m).padStart(2, '0')}`);
    fc.assert(
      fc.property(arbMonth, fc.integer({ min: -600, max: 600 }), (m, n) => {
        const s = shiftMonth(m, n);
        expect(shiftMonth(s, -n)).toBe(m);
        expect(monthsBetween(m, s)).toBe(n);
        expect(compareMonths(s, m)).toBe(Math.sign(n) as -1 | 0 | 1);
      }),
    );
  });
});
