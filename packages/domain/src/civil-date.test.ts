import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  type CivilDate,
  civilDate,
  civilDateAt,
  compareCivil,
  daysInMonth,
  diffDays,
  isCivilDate,
  parseCivilDate,
  SAO_PAULO,
  toParts,
} from './civil-date.ts';

const d = (s: string): CivilDate => parseCivilDate(s);

describe('parseCivilDate / isCivilDate', () => {
  it.each([
    '2026-09-30',
    '2026-01-01',
    '2026-12-31',
    '2028-02-29', // bissexto
    '2000-02-29', // divisível por 400: bissexto
    '2026-02-28',
    '0001-01-01',
    '9999-12-31',
  ])('aceita %s', (s) => {
    expect(parseCivilDate(s)).toBe(s);
    expect(isCivilDate(s)).toBe(true);
  });

  it.each([
    ['29/02 em ano não bissexto', '2026-02-29'],
    ['29/02 em 1900 (divisível por 100, não por 400)', '1900-02-29'],
    ['31 em mês de 30 dias', '2026-09-31'],
    ['30/02', '2028-02-30'],
    ['dia zero', '2026-09-00'],
    ['mês zero', '2026-00-10'],
    ['mês 13', '2026-13-01'],
    ['ano zero', '0000-01-01'],
    ['sem zero à esquerda', '2026-9-1'],
    ['formato brasileiro', '30/09/2026'],
    ['com hora', '2026-09-30T00:00:00'],
    ['com hora e Z', '2026-09-30T00:00:00Z'],
    ['espaço antes', ' 2026-09-30'],
    ['espaço depois', '2026-09-30 '],
    ['ano com 5 dígitos', '12026-09-30'],
    ['barra', '2026/09/30'],
    ['dígitos não ASCII', '２０２６-09-30'],
    ['vazio', ''],
  ])('rejeita %s (%s)', (_label, s) => {
    expect(() => parseCivilDate(s)).toThrow(RangeError);
    expect(isCivilDate(s)).toBe(false);
  });

  it.each([[null], [undefined], [20260930], [new Date('2026-09-30')]])(
    'isCivilDate(%o) = false para não-string',
    (v) => {
      expect(isCivilDate(v)).toBe(false);
    },
  );
});

describe('civilDate / toParts', () => {
  it.each([
    [2026, 9, 30, '2026-09-30'],
    [2028, 2, 29, '2028-02-29'],
    [1, 1, 1, '0001-01-01'],
    [999, 12, 31, '0999-12-31'],
  ])('civilDate(%d, %d, %d) = %s e toParts inverte', (y, m, day, expected) => {
    const date = civilDate(y, m, day);
    expect(date).toBe(expected);
    expect(toParts(date)).toEqual({ year: y, month: m, day });
  });

  it.each([
    [2026, 2, 29],
    [2026, 4, 31],
    [2026, 0, 1],
    [2026, 13, 1],
    [2026, 1, 0],
    [0, 1, 1],
    [10000, 1, 1],
    [2026.5, 1, 1],
    [2026, 1, 1.5],
    [Number.NaN, 1, 1],
  ])('civilDate(%d, %d, %d) lança', (y, m, day) => {
    expect(() => civilDate(y, m, day)).toThrow(RangeError);
  });

  it('toParts valida a entrada mesmo com cast', () => {
    expect(() => toParts('2026-02-29' as CivilDate)).toThrow(RangeError);
  });
});

describe('daysInMonth', () => {
  it.each([
    [2026, 1, 31],
    [2026, 2, 28],
    [2028, 2, 29],
    [2000, 2, 29],
    [1900, 2, 28],
    [2100, 2, 28],
    [2026, 4, 30],
    [2026, 6, 30],
    [2026, 9, 30],
    [2026, 11, 30],
    [2026, 12, 31],
  ])('daysInMonth(%d, %d) = %d', (y, m, expected) => {
    expect(daysInMonth(y, m)).toBe(expected);
  });

  it.each([
    [2026, 0],
    [2026, 13],
    [2026, 1.5],
  ])('daysInMonth(%d, %d) lança', (y, m) => {
    expect(() => daysInMonth(y, m)).toThrow(RangeError);
  });
});

describe('addDays', () => {
  it.each([
    ['2026-09-30', 1, '2026-10-01'],
    ['2026-09-30', 0, '2026-09-30'],
    ['2026-10-01', -1, '2026-09-30'],
    ['2026-12-31', 1, '2027-01-01'], // virada de ano
    ['2027-01-01', -1, '2026-12-31'],
    ['2026-02-28', 1, '2026-03-01'], // fevereiro comum
    ['2028-02-28', 1, '2028-02-29'], // fevereiro bissexto
    ['2028-02-29', 1, '2028-03-01'],
    ['2028-03-01', -1, '2028-02-29'],
    ['2026-01-01', 365, '2027-01-01'],
    ['2028-01-01', 366, '2029-01-01'],
    // dia do início do horário de verão de 2018 em SP (meia-noite não existiu): irrelevante para data civil
    ['2018-11-03', 1, '2018-11-04'],
    ['1970-01-01', -1, '1969-12-31'],
    ['0001-01-01', 0, '0001-01-01'],
  ])('addDays(%s, %d) = %s', (from, n, expected) => {
    expect(addDays(d(from), n)).toBe(expected);
  });

  it.each([
    ['2026-09-30', 1.5],
    ['2026-09-30', Number.NaN],
    ['9999-12-31', 1],
    ['0001-01-01', -1],
  ])('addDays(%s, %d) lança', (from, n) => {
    expect(() => addDays(d(from), n)).toThrow(RangeError);
  });

  it('confere com Date.UTC numa amostra (oráculo independente)', () => {
    const base = Date.UTC(2026, 0, 1);
    for (let n = -800; n <= 800; n += 7) {
      const expected = new Date(base + n * 86_400_000).toISOString().slice(0, 10);
      expect(addDays(d('2026-01-01'), n)).toBe(expected);
    }
  });
});

describe('addMonths (clamp no fim do mês)', () => {
  it.each([
    ['2026-01-31', 1, '2026-02-28'], // 31/01 + 1 mês, ano comum
    ['2028-01-31', 1, '2028-02-29'], // 31/01 + 1 mês, ano bissexto
    ['2026-01-30', 1, '2026-02-28'],
    ['2026-01-29', 1, '2026-02-28'],
    ['2026-01-28', 1, '2026-02-28'],
    ['2026-03-31', 1, '2026-04-30'],
    ['2026-03-31', -1, '2026-02-28'],
    ['2026-01-31', 2, '2026-03-31'],
    ['2026-09-30', 1, '2026-10-30'],
    ['2026-12-15', 1, '2027-01-15'], // virada de ano
    ['2027-01-15', -1, '2026-12-15'],
    ['2026-11-30', 3, '2027-02-28'],
    ['2028-02-29', 12, '2029-02-28'],
    ['2028-02-29', 48, '2032-02-29'],
    ['2026-09-30', 0, '2026-09-30'],
    ['2026-09-30', -12, '2025-09-30'],
    ['2026-09-30', 11, '2027-08-30'], // 12ª parcela
    ['2026-01-10', -13, '2024-12-10'],
  ])('addMonths(%s, %d) = %s', (from, n, expected) => {
    expect(addMonths(d(from), n)).toBe(expected);
  });

  it('não é associativa com clamp: some k a partir da data-base, não encadeie', () => {
    const base = d('2026-01-31');
    expect(addMonths(addMonths(base, 1), 1)).toBe('2026-03-28');
    expect(addMonths(base, 2)).toBe('2026-03-31');
  });

  it.each([
    ['2026-09-30', 0.5],
    ['9999-12-01', 1],
    ['0001-01-31', -1],
  ])('addMonths(%s, %d) lança', (from, n) => {
    expect(() => addMonths(d(from), n)).toThrow(RangeError);
  });
});

describe('diffDays / compareCivil', () => {
  it.each([
    ['2026-10-01', '2026-09-30', 1, 1],
    ['2026-09-30', '2026-10-01', -1, -1],
    ['2026-09-30', '2026-09-30', 0, 0],
    ['2027-01-01', '2026-12-31', 1, 1],
    ['2026-03-01', '2026-02-28', 1, 1],
    ['2028-03-01', '2028-02-28', 2, 1],
    ['2027-01-01', '2026-01-01', 365, 1],
    ['2029-01-01', '2028-01-01', 366, 1],
    ['2026-02-01', '2026-10-01', -242, -1],
  ])('diffDays(%s, %s) = %d, compareCivil = %d', (a, b, diff, cmp) => {
    expect(diffDays(d(a), d(b))).toBe(diff);
    expect(compareCivil(d(a), d(b))).toBe(cmp);
  });

  it('diffDays(0) nunca é -0', () => {
    expect(Object.is(diffDays(d('2026-09-30'), d('2026-09-30')), 0)).toBe(true);
  });

  it('ordena como array.sort', () => {
    const dates = ['2027-01-01', '2026-02-28', '2026-12-31', '2026-02-01'].map(d);
    expect([...dates].sort(compareCivil)).toEqual([
      '2026-02-01',
      '2026-02-28',
      '2026-12-31',
      '2027-01-01',
    ]);
  });

  it('propriedade: addDays e diffDays são inversas; sinal de diffDays = compareCivil', () => {
    const dateArb = fc
      .integer({ min: -700_000, max: 2_900_000 })
      .map((n) => addDays(d('0001-01-01'), n + 700_000));
    fc.assert(
      fc.property(dateArb, dateArb, (a, b) => {
        const n = diffDays(b, a);
        expect(addDays(a, n)).toBe(b);
        expect(Math.sign(diffDays(a, b)) || 0).toBe(compareCivil(a, b));
      }),
    );
  });
});

describe('civilDateAt', () => {
  it('SAO_PAULO é o identificador IANA', () => {
    expect(SAO_PAULO).toBe('America/Sao_Paulo');
  });

  it.each([
    // SP em UTC−3 (sem horário de verão desde 2019)
    ['2026-10-01T02:59:59.999Z', '2026-09-30'],
    ['2026-10-01T03:00:00.000Z', '2026-10-01'],
    ['2027-01-01T02:59:59Z', '2026-12-31'], // virada de ano
    ['2027-01-01T03:00:00Z', '2027-01-01'],
    ['2028-03-01T02:00:00Z', '2028-02-29'], // bissexto
    ['2026-09-30T12:00:00-03:00', '2026-09-30'],
    // horário de verão histórico (UTC−2): começou em 04/11/2018, meia-noite pulou para 01:00
    ['2018-11-04T02:59:59Z', '2018-11-03'], // 23:59:59 −03 do dia 03
    ['2018-11-04T03:00:00Z', '2018-11-04'], // 01:00 −02 (00:00–00:59 não existiram)
    ['2019-01-01T01:59:59Z', '2018-12-31'], // 23:59:59 −02
    ['2019-01-01T02:00:00Z', '2019-01-01'],
  ])('%s → %s em São Paulo (padrão)', (iso, expected) => {
    expect(civilDateAt(new Date(iso))).toBe(expected);
  });

  it.each([
    ['2026-10-01T02:59:59Z', 'UTC', '2026-10-01'],
    ['2026-09-30T15:30:00Z', 'Asia/Tokyo', '2026-10-01'],
    ['2026-10-01T02:59:59Z', 'America/Sao_Paulo', '2026-09-30'],
  ])('%s em %s → %s', (iso, tz, expected) => {
    expect(civilDateAt(new Date(iso), tz)).toBe(expected);
  });

  it.each([
    ['Date inválida', () => civilDateAt(new Date('não é data'))],
    ['fuso desconhecido', () => civilDateAt(new Date('2026-09-30T12:00:00Z'), 'Marte/Olimpo')],
    ['antes de Cristo', () => civilDateAt(new Date(Date.UTC(-5, 0, 1)), 'UTC')],
    ['ano 10000', () => civilDateAt(new Date(Date.UTC(10000, 0, 1)), 'UTC')],
  ])('lança RangeError: %s', (_label, op) => {
    expect(op).toThrow(RangeError);
  });
});
