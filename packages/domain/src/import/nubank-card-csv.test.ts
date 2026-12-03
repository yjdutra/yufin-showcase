import { describe, expect, it } from 'vitest';
import { nubankFixture } from '../../test/fixtures.ts';
import { sumCents } from '../money.ts';
import { dueDateFromFileName, parseNubankCardCsv } from './nubank-card-csv.ts';
import { StatementParseError } from './types.ts';

describe('dueDateFromFileName', () => {
  it.each([
    ['Nubank_2026-09-08.csv', '2026-09-08'],
    ['Nubank_2026-09-08 (1).csv', '2026-09-08'],
    ['Nubank_2026-09-08(2).csv', '2026-09-08'],
    ['nubank_2026-12-08.CSV', '2026-12-08'],
    ['/home/fulano/Downloads/Nubank_2027-01-08.csv', '2027-01-08'],
    ['C:\\Users\\fulano\\Nubank_2028-02-08.csv', '2028-02-08'],
    ['Nubank_2026-02-30.csv', null],
    ['Nubank_2026-9-8.csv', null],
    ['fatura.csv', null],
    ['Nubank_2026-09-08.ofx', null],
    ['NU_123_01SET2026_30SET2026.csv', null],
  ])('%s → %s', (name, expected) => {
    expect(dueDateFromFileName(name)).toBe(expected);
  });
});

describe('parseNubankCardCsv', () => {
  const fixture = nubankFixture('fatura-fechada.csv');
  const parsed = parseNubankCardCsv(fixture, { fileName: 'Nubank_2026-03-08.csv' });

  it('fatura vem do nome do arquivo, inclusive para o lançamento tardio', () => {
    expect(parsed.dueDate).toBe('2026-03-08');
    expect(parsed.entries.at(-1)?.date).toBe('2026-01-31');
    expect(parsed.entries).toHaveLength(19);
  });

  it('inverte o sinal: compra < 0, pagamento e estorno > 0', () => {
    const by = (d: string) => parsed.entries.find((e) => e.description === d);
    expect(by('Padaria Exemplo')?.amountCents).toBe(-1250);
    expect(by('Mp *Loja Fulano 12345')?.amountCents).toBe(-123456);
    expect(by('Pagamento recebido')?.amountCents).toBe(250000);
    expect(by('Estorno de "99food *Restaurante Exemplo" (99 Food)')?.amountCents).toBe(3000);
    expect(by('IOF de "Servico Nuvem Exemplo"')?.amountCents).toBe(-175);
  });

  it('extrai parcela dos dois formatos de sufixo', () => {
    const inst = parsed.entries
      .filter((e) => e.installment)
      .map((e) => [e.description, e.installment]);
    expect(inst).toEqual([
      ['Loja Parcelada Exemplo - Parcela 3/10', { number: 3, count: 10 }],
      ['Outra Loja Exemplo - 2/4', { number: 2, count: 4 }],
      ['Pix no Crédito - Beltrano Exemplo - 1/2', { number: 1, count: 2 }],
      ['Parcelamento de Fatura (08/Outubro) - 6/6', { number: 6, count: 6 }],
    ]);
  });

  it('total da fatura = −Σ linhas sem o pagamento', () => {
    const semPagamento = parsed.entries.filter((e) => e.description !== 'Pagamento recebido');
    expect(-sumCents(semPagamento.map((e) => e.amountCents))).toBe(457_170);
  });

  it('linha e índice de cada lançamento', () => {
    expect(parsed.entries[0]).toMatchObject({ index: 0, line: 2 });
    expect(parsed.entries[18]).toMatchObject({ index: 18, line: 20 });
  });

  it('dueDate explícito vence o nome, com aviso', () => {
    const p = parseNubankCardCsv(fixture, {
      fileName: 'Nubank_2026-03-08.csv',
      dueDate: '2026-04-08' as never,
    });
    expect(p.dueDate).toBe('2026-04-08');
    expect(p.warnings.map((w) => w.code)).toEqual(['DUE_DATE_OVERRIDE']);
  });

  it('sem fatura no nome e sem dueDate → DUE_DATE_REQUIRED', () => {
    expect(() => parseNubankCardCsv(fixture, { fileName: 'fatura.csv' })).toThrow(
      expect.objectContaining({ code: 'DUE_DATE_REQUIRED' }),
    );
  });

  it('variante antiga com category e ponto decimal', () => {
    const p = parseNubankCardCsv(nubankFixture('fatura-antiga-category.csv'), {
      fileName: 'Nubank_2026-03-08.csv',
    });
    expect(p.entries).toEqual([
      {
        index: 0,
        line: 2,
        date: '2026-02-03',
        amountCents: -15237,
        description: 'Bar do Fulano, Unidade 2',
        sourceCategory: 'restaurante',
      },
      {
        index: 1,
        line: 3,
        date: '2026-02-04',
        amountCents: 120000,
        description: 'Pagamento recebido',
      },
    ]);
  });

  it('BOM e CRLF', () => {
    const p = parseNubankCardCsv(`\uFEFF${fixture.replaceAll('\n', '\r\n')}`, {
      fileName: 'Nubank_2026-03-08.csv',
    });
    expect(p.entries).toEqual(parsed.entries);
  });

  it('colunas em outra ordem', () => {
    const p = parseNubankCardCsv('amount,title,date\n"1,00",X,2026-02-01\n', {
      fileName: 'Nubank_2026-03-08.csv',
    });
    expect(p.entries[0]).toMatchObject({ amountCents: -100, description: 'X', date: '2026-02-01' });
  });

  it('valor zero nunca vira -0', () => {
    const p = parseNubankCardCsv(
      'date,title,amount\n2026-02-01,X,"- 0,00"\n2026-02-01,Y,"0,00"\n',
      {
        fileName: 'Nubank_2026-03-08.csv',
      },
    );
    for (const e of p.entries) expect(Object.is(e.amountCents, -0)).toBe(false);
  });

  it('só cabeçalho → fatura sem lançamentos', () => {
    expect(
      parseNubankCardCsv('date,title,amount\n', { fileName: 'Nubank_2026-03-08.csv' }).entries,
    ).toEqual([]);
  });

  it.each([
    ['data inválida', 'date,title,amount\n2026-02-30,X,"1,00"\n', 'BAD_DATE', 2],
    ['data brasileira', 'date,title,amount\n01/02/2026,X,"1,00"\n', 'BAD_DATE', 2],
    ['valor inválido', 'date,title,amount\n2026-02-01,X,"1,0"\n', 'BAD_AMOUNT', 2],
    ['coluna faltando', 'date,title\n2026-02-01,X\n', 'MISSING_COLUMN', 1],
    ['campos a mais', 'date,title,amount\n2026-02-01,X,"1,00",Y\n', 'BAD_ROW', 2],
  ])('erro: %s', (_l, text, code, line) => {
    try {
      parseNubankCardCsv(text, { fileName: 'Nubank_2026-03-08.csv' });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(StatementParseError);
      expect(e).toMatchObject({ code, line });
    }
  });

  it('limites de tamanho e de linhas', () => {
    expect(() =>
      parseNubankCardCsv(fixture, { fileName: 'Nubank_2026-03-08.csv', maxChars: 100 }),
    ).toThrow(expect.objectContaining({ code: 'TOO_LARGE' }));
    expect(() =>
      parseNubankCardCsv(fixture, { fileName: 'Nubank_2026-03-08.csv', maxEntries: 5 }),
    ).toThrow(expect.objectContaining({ code: 'TOO_MANY_LINES' }));
  });
});
