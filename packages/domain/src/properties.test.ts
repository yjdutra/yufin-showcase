// Propriedades (fast-check) que complementam as tabelas de money/allocate/civil-date: invariantes
// de dinheiro e datas contra oráculos independentes (BigInt, Date.UTC, toISOString).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { allocate } from './allocate.ts';
import {
  addDays,
  addMonths,
  type CivilDate,
  civilDate,
  civilDateAt,
  daysInMonth,
  diffDays,
  parseCivilDate,
  toParts,
} from './civil-date.ts';
import { type Cents, cents, isCents, negateCents, sumCents } from './money.ts';

// Valores até ~R$ 10 bilhões por item: somas de até 60 itens nunca saem da faixa segura.
const centsArb = fc.integer({ min: -1_000_000_000_000, max: 1_000_000_000_000 }).map(cents);
const dateArb = fc
  .integer({ min: 0, max: diffDays(parseCivilDate('9999-12-31'), parseCivilDate('0001-01-01')) })
  .map((n) => addDays(parseCivilDate('0001-01-01'), n));

describe('propriedades de dinheiro', () => {
  it('cents rejeita todo número que não é inteiro seguro', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.double({ noNaN: false }).filter((x) => !Number.isSafeInteger(x)),
          fc.constantFrom(Number.MAX_SAFE_INTEGER + 1, -Number.MAX_SAFE_INTEGER - 1),
        ),
        (x) => {
          expect(() => cents(x)).toThrow(RangeError);
        },
      ),
    );
  });

  it('sumCents confere com a soma exata em BigInt, independe da ordem e nunca dá -0', () => {
    fc.assert(
      fc.property(fc.array(centsArb, { maxLength: 60 }), (xs) => {
        const total = sumCents(xs);
        const exact = xs.reduce((acc, x) => acc + BigInt(x), 0n);
        expect(BigInt(total)).toBe(exact);
        expect(sumCents([...xs].reverse())).toBe(total);
        expect(isCents(total)).toBe(true);
      }),
    );
  });

  it('as duas pernas de uma transferência somam zero no consolidado', () => {
    fc.assert(
      fc.property(centsArb, fc.array(centsArb, { maxLength: 20 }), (amount, others) => {
        const legs: Cents[] = [amount, negateCents(amount)];
        expect(sumCents([...others, ...legs])).toBe(sumCents(others));
      }),
    );
  });
});

describe('propriedades de allocate', () => {
  const weightsArb = fc
    .array(fc.integer({ min: 0, max: 1_000 }), { minLength: 1, maxLength: 24 })
    .filter((ws) => ws.some((w) => w > 0));

  it('total negativo espelha o positivo (estorno = −compra, resíduo nas mesmas posições)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000_000 }).map(cents), weightsArb, (t, ws) => {
        expect(allocate(negateCents(t), ws)).toEqual(allocate(t, ws).map(negateCents));
      }),
    );
  });

  it('pesos iguais (parcelas): partes diferem em no máximo 1 centavo e o resíduo vem primeiro', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000_000_000 }).map(cents),
        fc.integer({ min: 1, max: 48 }),
        (total, n) => {
          const parts = allocate(total, Array(n).fill(1));
          expect(sumCents(parts)).toBe(total);
          const max = Math.max(...parts);
          const min = Math.min(...parts);
          expect(max - min).toBeLessThanOrEqual(1);
          // Não crescente: os centavos que sobram ficam nas primeiras parcelas.
          for (let i = 1; i < parts.length; i++) {
            expect(parts[i] as number).toBeLessThanOrEqual(parts[i - 1] as number);
          }
        },
      ),
    );
  });

  it('peso zero recebe sempre zero', () => {
    fc.assert(
      fc.property(centsArb, weightsArb, (t, ws) => {
        const parts = allocate(t, ws);
        ws.forEach((w, i) => {
          if (w === 0) expect(parts[i]).toBe(0);
        });
      }),
    );
  });
});

describe('propriedades de datas civis', () => {
  it('addMonths avança exatamente n meses e faz clamp no fim do mês', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1900, max: 2200 }),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 1, max: 31 }),
        fc.integer({ min: -600, max: 600 }),
        (y, m, rawDay, n) => {
          const from = civilDate(y, m, Math.min(rawDay, daysInMonth(y, m)));
          const to = toParts(addMonths(from, n));
          const src = toParts(from);
          expect(to.year * 12 + to.month - (src.year * 12 + src.month)).toBe(n);
          expect(to.day).toBe(Math.min(src.day, daysInMonth(to.year, to.month)));
        },
      ),
    );
  });

  it('addMonths ida e volta preserva a data quando o dia existe em todo mês (≤ 28)', () => {
    fc.assert(
      fc.property(
        dateArb.filter((d) => toParts(d).day <= 28 && toParts(d).year > 100),
        fc.integer({ min: -1200, max: 1200 }),
        (d, n) => {
          fc.pre(toParts(d).year + Math.ceil(n / 12) < 9999);
          expect(addMonths(addMonths(d, n), -n)).toBe(d);
        },
      ),
    );
  });

  it('addDays confere com Date UTC (oráculo independente) em toda a faixa', () => {
    fc.assert(
      fc.property(dateArb, fc.integer({ min: -400_000, max: 400_000 }), (d, n) => {
        const expected = new Date(utcMidnightMs(d) + n * 86_400_000);
        fc.pre(expected.getUTCFullYear() >= 1 && expected.getUTCFullYear() <= 9999);
        expect(addDays(d, n)).toBe(expected.toISOString().slice(0, 10));
      }),
    );
  });

  it('civilDateAt em UTC confere com toISOString para qualquer instante de 0001 a 9999', () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('0001-01-01T00:00:00.000Z'),
          max: new Date('9999-12-31T23:59:59.999Z'),
          noInvalidDate: true,
        }),
        (instant) => {
          expect(civilDateAt(instant, 'UTC')).toBe(instant.toISOString().slice(0, 10));
        },
      ),
    );
  });

  it('civilDateAt em São Paulo = data UTC de (instante − 3 h) desde o fim do horário de verão', () => {
    // O Brasil aboliu o horário de verão em 2019 (último fim: 17/02/2019); desde então SP é UTC−3.
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('2019-02-17T03:00:00.000Z'),
          max: new Date('2100-12-31T23:59:59.999Z'),
          noInvalidDate: true,
        }),
        (instant) => {
          const oracle = new Date(instant.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
          expect(civilDateAt(instant)).toBe(oracle);
        },
      ),
    );
  });
});

/** Meia-noite UTC da data via `Date` (setUTCFullYear aceita anos 0001–0099 sem o desvio de 1900). */
function utcMidnightMs(d: CivilDate): number {
  const { year, month, day } = toParts(d);
  const dt = new Date(0);
  dt.setUTCFullYear(year, month - 1, day);
  return dt.getTime();
}
