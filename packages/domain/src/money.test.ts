import { describe, expect, it } from 'vitest';
import { addCents, type Cents, cents, isCents, negateCents, subCents, sumCents } from './money.ts';

const MAX = Number.MAX_SAFE_INTEGER;
const MIN = Number.MIN_SAFE_INTEGER;

describe('cents', () => {
  it.each([
    [0, 0],
    [1, 1],
    [-1, -1],
    [38558, 38558],
    [-38558, -38558],
    [MAX, MAX],
    [MIN, MIN],
  ])('aceita inteiro seguro %d', (input, expected) => {
    expect(cents(input)).toBe(expected);
  });

  it('normaliza -0 para 0', () => {
    expect(Object.is(cents(-0), 0)).toBe(true);
  });

  it.each([
    ['float', 94.59],
    ['meio centavo', 0.5],
    ['float que parece inteiro após soma', 0.1 + 0.2],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['acima do seguro', MAX + 1],
    ['abaixo do seguro', MIN - 1],
  ])('rejeita %s', (_label, input) => {
    expect(() => cents(input)).toThrow(RangeError);
  });

  it.each([
    ['string', '100'],
    ['bigint', 100n],
    ['null', null],
    ['undefined', undefined],
  ])('rejeita tipo não numérico (%s)', (_label, input) => {
    expect(() => cents(input as unknown as number)).toThrow(RangeError);
  });
});

describe('isCents', () => {
  it.each([
    [0, true],
    [-1, true],
    [MAX, true],
    [MIN, true],
    [-0, false],
    [1.5, false],
    [Number.NaN, false],
    [MAX + 1, false],
    ['1', false],
    [1n, false],
    [null, false],
    [undefined, false],
  ])('isCents(%o) = %s', (input, expected) => {
    expect(isCents(input)).toBe(expected);
  });
});

describe('addCents / subCents', () => {
  it.each([
    [100, 250, 350],
    [100, -250, -150],
    [0, 0, 0],
    [MAX - 1, 1, MAX],
    [MIN + 1, -1, MIN],
  ])('addCents(%d, %d) = %d', (a, b, expected) => {
    expect(addCents(cents(a), cents(b))).toBe(expected);
  });

  it.each([
    [100, 250, -150],
    [0, 0, 0],
    [MIN + 1, 1, MIN],
    [MAX - 1, -1, MAX],
  ])('subCents(%d, %d) = %d', (a, b, expected) => {
    expect(subCents(cents(a), cents(b))).toBe(expected);
  });

  it.each([
    [5, 5],
    [-5, -5],
    [0, 0],
  ])('x − x nunca produz -0 (x = %d)', (a, b) => {
    expect(Object.is(subCents(cents(a), cents(b)), 0)).toBe(true);
    expect(Object.is(addCents(cents(a), cents(-b)), 0)).toBe(true);
  });

  it.each([
    ['add acima do máximo', () => addCents(cents(MAX), cents(1))],
    ['add abaixo do mínimo', () => addCents(cents(MIN), cents(-1))],
    ['add máximo + máximo', () => addCents(cents(MAX), cents(MAX))],
    ['sub abaixo do mínimo', () => subCents(cents(MIN), cents(1))],
    ['sub acima do máximo', () => subCents(cents(MAX), cents(-1))],
  ])('estouro lança RangeError (%s)', (_label, op) => {
    expect(op).toThrow(RangeError);
  });

  it('rejeita operando float forjado por cast (0.5 + 0.5 daria 1 silenciosamente)', () => {
    const forged = 0.5 as Cents;
    expect(() => addCents(forged, forged)).toThrow(RangeError);
    expect(() => subCents(cents(1), forged)).toThrow(RangeError);
  });
});

describe('negateCents', () => {
  it.each([
    [100, -100],
    [-100, 100],
    [MAX, -MAX],
    [MIN, MAX], // MIN = −MAX, então é simétrico
  ])('negateCents(%d) = %d', (a, expected) => {
    expect(negateCents(cents(a))).toBe(expected);
  });

  it('negar zero dá 0, não -0', () => {
    expect(Object.is(negateCents(cents(0)), 0)).toBe(true);
  });
});

describe('sumCents', () => {
  it.each<[string, number[], number]>([
    ['vazio', [], 0],
    ['um item', [4590], 4590],
    ['fatura com estorno', [9459, 15237, -9459], 15237],
    ['compra e pagamento se anulam', [38558, -38558], 0],
    ['negativos', [-1, -2, -3], -6],
  ])('%s', (_label, xs, expected) => {
    const result = sumCents(xs.map(cents));
    expect(result).toBe(expected);
    expect(Object.is(result, -0)).toBe(false);
  });

  it('aceita qualquer iterável (Set, gerador)', () => {
    function* gen(): Generator<Cents> {
      yield cents(1);
      yield cents(2);
    }
    expect(sumCents(gen())).toBe(3);
    expect(sumCents(new Set([cents(10), cents(20)]))).toBe(30);
  });

  it('estouro intermediário lança, mesmo que o total final coubesse', () => {
    expect(() => sumCents([cents(MAX), cents(1), cents(-1)])).toThrow(RangeError);
  });
});
