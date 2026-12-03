import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type Cents, cents } from '../money.ts';
import {
  formatBrlComma,
  formatBrlDot,
  parseBrlAmount,
  parseBrlComma,
  parseBrlDot,
} from './parse-brl.ts';

const safeCents = fc
  .integer({ min: Number.MIN_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER })
  .map((n) => cents(n));

describe('parseBrlComma (CSV do cartão 2026)', () => {
  it.each([
    ['94,59', 9459],
    ['- 385,58', -38558],
    ['- 6.543,21', -654321],
    ['-6.543,21', -654321],
    ['1.234,56', 123456],
    ['1234,56', 123456],
    ['1.234.567,89', 123456789],
    ['0,00', 0],
    ['- 0,00', 0],
    ['0,01', 1],
    ['- 0,01', -1],
    ['+ 10,00', 1000],
    ['−5,00', -500],
    ['  12,30  ', 1230],
  ])('%s → %d', (s, expected) => {
    const r = parseBrlComma(s);
    expect(r).toBe(expected);
    expect(Object.is(r, -0)).toBe(false);
  });

  it.each([
    ['milhar sem decimais é ambíguo', '1.234'],
    ['uma casa', '12,3'],
    ['três casas', '12,345'],
    ['duas vírgulas', '1,234,56'],
    ['grupo de milhar errado', '1.23,45'],
    ['grupo de milhar de 4', '1.2345,67'],
    ['zero à esquerda', '01,00'],
    ['vazio', ''],
    ['só espaço', '   '],
    ['texto', 'abc'],
    ['ponto decimal', '12.34'],
    ['sinal duplo', '--1,00'],
    ['R$', 'R$ 1,00'],
    ['estouro', '90.071.992.547.409,92'],
  ])('rejeita %s (%s)', (_l, s) => {
    expect(() => parseBrlComma(s)).toThrow(RangeError);
  });

  it('erro diz o valor e o motivo', () => {
    expect(() => parseBrlComma('12,3')).toThrow(/"12,3".*2 casas/);
  });
});

describe('parseBrlDot (conta, OFX, CSV antigo)', () => {
  it.each([
    ['-4321.09', -432109],
    ['6500.00', 650000],
    ['1.21', 121],
    ['-50', -5000],
    ['1.5', 150],
    ['0.00', 0],
    ['-0.00', 0],
    ['-0', 0],
    ['152.37', 15237],
    ['-1200.00', -120000],
    ['90071992547409.91', 9007199254740991],
  ])('%s → %d', (s, expected) => {
    const r = parseBrlDot(s);
    expect(r).toBe(expected);
    expect(Object.is(r, -0)).toBe(false);
  });

  it.each([
    ['três casas', '1.234'],
    ['vírgula', '12,34'],
    ['milhar com ponto', '1.234.56'],
    ['vazio', ''],
    ['texto', 'NaN'],
    ['expoente', '1e3'],
    ['ponto sem casas', '12.'],
    ['estouro', '90071992547409.92'],
  ])('rejeita %s (%s)', (_l, s) => {
    expect(() => parseBrlDot(s)).toThrow(RangeError);
  });
});

describe('parseBrlAmount escolhe o formato pelo próprio valor', () => {
  it.each([
    ['"- 385,58" (vírgula)', '- 385,58', -38558],
    ['152.37 (ponto)', '152.37', 15237],
    ['1234 (inteiro)', '1234', 123400],
  ])('%s', (_l, s, expected) => {
    expect(parseBrlAmount(s)).toBe(expected);
  });

  it('"1.234" não vira mil duzentos e trinta e quatro', () => {
    expect(() => parseBrlAmount('1.234')).toThrow(RangeError);
  });
});

describe('formatação', () => {
  it.each([
    [0, '0,00', '0.00'],
    [1, '0,01', '0.01'],
    [-38558, '- 385,58', '-385.58'],
    [123456789, '1.234.567,89', '1234567.89'],
    [-100000, '- 1.000,00', '-1000.00'],
  ])('%d → %s / %s', (c, comma, dot) => {
    expect(formatBrlComma(cents(c))).toBe(comma);
    expect(formatBrlDot(cents(c))).toBe(dot);
  });

  it('propriedade: parse(format(c)) = c nos dois formatos', () => {
    fc.assert(
      fc.property(safeCents, (c: Cents) => {
        expect(parseBrlComma(formatBrlComma(c))).toBe(c);
        expect(parseBrlDot(formatBrlDot(c))).toBe(c);
        expect(parseBrlAmount(formatBrlComma(c))).toBe(c);
        expect(parseBrlAmount(formatBrlDot(c))).toBe(c);
      }),
      { numRuns: 2000 },
    );
  });
});
