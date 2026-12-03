import { daysInMonth } from '../civil-date.ts';
import { parseMonth } from '../reports/monthly-summary.ts';

/**
 * Aritmética de mês civil (`AAAA-MM`), sem `Date`. A ordem lexicográfica da string é a ordem
 * cronológica (largura fixa), então comparar strings validadas basta.
 */

const fmt = (year: number, month: number) =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;

/** Índice absoluto do mês (ano·12 + mês − 1). */
function monthIndex(month: string): number {
  const { year, month: m } = parseMonth(month);
  return year * 12 + (m - 1);
}

/** Soma `n` meses (negativo volta). Ex.: `shiftMonth('2026-12', 1)` = `'2027-01'`. */
export function shiftMonth(month: string, n: number): string {
  if (!Number.isSafeInteger(n)) throw new RangeError(`shiftMonth: n inválido: ${String(n)}`);
  const idx = monthIndex(month) + n;
  const year = Math.floor(idx / 12);
  if (year < 1 || year > 9999) throw new RangeError(`shiftMonth: fora da faixa (${year})`);
  return fmt(year, idx - year * 12 + 1);
}

/** Meses de `from` até `to`: `to − from` (0 no mesmo mês; negativo se `to` vem antes). */
export function monthsBetween(from: string, to: string): number {
  return monthIndex(to) - monthIndex(from);
}

/** `-1 | 0 | 1` (valida os dois meses). */
export function compareMonths(a: string, b: string): -1 | 0 | 1 {
  const d = monthsBetween(b, a);
  return d < 0 ? -1 : d > 0 ? 1 : 0;
}

/** Dias do mês `AAAA-MM` (fevereiro considera bissexto). */
export function daysInMonthOf(month: string): number {
  const { year, month: m } = parseMonth(month);
  return daysInMonth(year, m);
}
