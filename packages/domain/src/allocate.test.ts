import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { allocate } from './allocate.ts';
import { cents, negateCents, sumCents } from './money.ts';

describe('allocate — maior resto', () => {
  it.each<[string, number, number[], number[]]>([
    ['divisão exata', 900, [1, 1, 1], [300, 300, 300]],
    ['100 em 3: resíduo na primeira', 100, [1, 1, 1], [34, 33, 33]],
    ['200 em 3: resíduo nas duas primeiras', 200, [1, 1, 1], [67, 67, 66]],
    ['parcela única', 123456, [1], [123456]],
    ['total zero', 0, [1, 2, 3], [0, 0, 0]],
    ['1 centavo em 3', 1, [1, 1, 1], [1, 0, 0]],
    ['2 centavos em 3', 2, [1, 1, 1], [1, 1, 0]],
    // 1135,00 em 12 parcelas: 94,58 × 12 = 1134,96 → 4 centavos nas 4 primeiras
    ['12 parcelas', 113500, Array(12).fill(1), [...Array(4).fill(9459), ...Array(8).fill(9458)]],
    // restos: 10·1/6=1,67 · 10·2/6=3,33 · 10·3/6=5 → piso [1,3,5], sobra 1 → maior resto (0,67) é o índice 0
    ['pesos distintos', 10, [1, 2, 3], [2, 3, 5]],
    // 6·[2,1,1]/4 = [3; 1,5; 1,5]: índice 0 exato, índices 1 e 2 empatam no resto → menor índice
    ['empate de restos entre índices não iniciais', 6, [2, 1, 1], [3, 2, 1]],
    // 5·[2,1,1]/4 = [2,5; 1,25; 1,25]: maior resto (0,5) vence, não o menor índice por si só
    ['maior resto prevalece sobre índice', 5, [1, 1, 2], [1, 1, 3]],
    ['peso zero recebe 0', 100, [0, 1, 0, 1], [0, 50, 0, 50]],
    ['peso zero com resíduo', 101, [1, 0, 1], [51, 0, 50]],
    ['pesos fracionários', 100, [0.5, 0.25, 0.25], [50, 25, 25]],
    ['pesos fracionários com resíduo', 100, [0.1, 0.2, 0.7], [10, 20, 70]],
    [
      'pesos em centavos (rateio proporcional a valores)',
      1000,
      [3333, 3333, 3334],
      [333, 333, 334],
    ],
  ])('%s: allocate(%d, %j) = %j', (_label, total, weights, expected) => {
    const result = allocate(cents(total), weights);
    expect(result).toEqual(expected);
    expect(sumCents(result)).toBe(total);
  });

  it.each<[string, number, number[], number[]]>([
    ['-100 em 3 (espelho de 100)', -100, [1, 1, 1], [-34, -33, -33]],
    ['-1 em 3', -1, [1, 1, 1], [-1, 0, 0]],
    ['-10 com pesos distintos', -10, [1, 2, 3], [-2, -3, -5]],
    [
      'estorno de 12 parcelas',
      -113500,
      Array(12).fill(1),
      [...Array(4).fill(-9459), ...Array(8).fill(-9458)],
    ],
  ])('total negativo é simétrico — %s', (_label, total, weights, expected) => {
    const result = allocate(cents(total), weights);
    expect(result).toEqual(expected);
    expect(sumCents(result)).toBe(total);
    expect(allocate(cents(-total), weights).map(negateCents)).toEqual(expected);
  });

  it('nunca devolve -0', () => {
    const result = allocate(cents(-1), [1, 1, 1]);
    expect(result.some((x) => Object.is(x, -0))).toBe(false);
  });

  it('total no limite seguro não perde precisão', () => {
    const result = allocate(cents(Number.MAX_SAFE_INTEGER), [1, 1, 1]);
    expect(sumCents(result)).toBe(Number.MAX_SAFE_INTEGER);
    expect(result).toEqual([3002399751580331, 3002399751580330, 3002399751580330]);
  });

  it('pesos de ordens de grandeza muito diferentes são exatos', () => {
    expect(allocate(cents(100), [1e300, 1e-300])).toEqual([100, 0]);
  });

  it.each<[string, number, number[]]>([
    ['lista vazia', 100, []],
    ['todos zero', 100, [0, 0]],
    ['peso negativo', 100, [1, -1]],
    ['peso NaN', 100, [1, Number.NaN]],
    ['peso infinito', 100, [1, Number.POSITIVE_INFINITY]],
    ['total float', 10.5, [1, 1]],
  ])('lança RangeError: %s', (_label, total, weights) => {
    expect(() => allocate(total as never, weights)).toThrow(RangeError);
  });

  it('propriedade: Σ = total, partes diferem do ideal em menos de 1 centavo', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }),
        fc
          .array(fc.nat({ max: 10_000 }), { minLength: 1, maxLength: 24 })
          .filter((ws) => ws.some((w) => w > 0)),
        (total, weights) => {
          const result = allocate(cents(total), weights);
          const sumW = weights.reduce((a, b) => a + b, 0);
          expect(result).toHaveLength(weights.length);
          expect(sumCents(result)).toBe(total);
          result.forEach((part, i) => {
            const ideal = (total * (weights[i] ?? 0)) / sumW;
            expect(Math.abs(part - ideal)).toBeLessThan(1 + 1e-6);
            if (weights[i] === 0) expect(part).toBe(0);
          });
        },
      ),
    );
  });
});
