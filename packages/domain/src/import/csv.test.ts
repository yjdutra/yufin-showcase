import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseCsv, readCsvTable, serializeCsv } from './csv.ts';
import { StatementParseError } from './types.ts';

const fields = (text: string) => parseCsv(text).map((r) => r.fields);

describe('parseCsv (RFC 4180)', () => {
  it.each([
    [
      'LF com linha final',
      'a,b\n1,2\n',
      [
        ['a', 'b'],
        ['1', '2'],
      ],
    ],
    [
      'LF sem linha final',
      'a,b\n1,2',
      [
        ['a', 'b'],
        ['1', '2'],
      ],
    ],
    [
      'CRLF',
      'a,b\r\n1,2\r\n',
      [
        ['a', 'b'],
        ['1', '2'],
      ],
    ],
    [
      'CR sozinho',
      'a,b\r1,2',
      [
        ['a', 'b'],
        ['1', '2'],
      ],
    ],
    [
      'BOM',
      '﻿a,b\n1,2\n',
      [
        ['a', 'b'],
        ['1', '2'],
      ],
    ],
    ['aspas dobradas', 'x\n"IOF de ""Loja"""\n', [['x'], ['IOF de "Loja"']]],
    [
      'vírgula dentro de aspas',
      'a,b\n"Bar, Unidade 2","- 1,00"\n',
      [
        ['a', 'b'],
        ['Bar, Unidade 2', '- 1,00'],
      ],
    ],
    ['quebra dentro de aspas', 'a\n"linha 1\nlinha 2"\n', [['a'], ['linha 1\nlinha 2']]],
    [
      'campo vazio no meio e no fim',
      'a,b,c\n1,,\n',
      [
        ['a', 'b', 'c'],
        ['1', '', ''],
      ],
    ],
    ['linhas vazias ignoradas', 'a\n\n1\n\n\n', [['a'], ['1']]],
    ['aspa no meio de campo sem aspas é literal', 'a\nab"c\n', [['a'], ['ab"c']]],
    [
      'acentos',
      'Data,Descrição\n01/02/2026,Crédito em conta\n',
      [
        ['Data', 'Descrição'],
        ['01/02/2026', 'Crédito em conta'],
      ],
    ],
  ])('%s', (_l, text, expected) => {
    expect(fields(text)).toEqual(expected);
  });

  it('linha física de cada registro (conta quebras dentro de aspas)', () => {
    const rows = parseCsv('h\n"a\nb"\nc\n');
    expect(rows.map((r) => r.line)).toEqual([1, 2, 4]);
  });

  it.each([
    ['aspas sem fechamento', 'a\n"abc\n', 2],
    ['texto depois da aspa de fechamento', 'a\n"abc"x\n', 2],
  ])('erro MALFORMED_CSV: %s', (_l, text, line) => {
    try {
      parseCsv(text);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(StatementParseError);
      expect((e as StatementParseError).code).toBe('MALFORMED_CSV');
      expect((e as StatementParseError).line).toBe(line);
    }
  });

  it('propriedade: parse(serialize(linhas)) = linhas', () => {
    const field = fc.string({
      unit: fc.constantFrom('a', 'Ç', ',', '"', '\n', '\r\n', ' ', '-', '1'),
    });
    const row = fc.array(field, { minLength: 2, maxLength: 5 });
    fc.assert(
      fc.property(
        fc.array(row, { minLength: 1, maxLength: 6 }),
        fc.constantFrom('\n', '\r\n'),
        (rows, eol) => {
          expect(fields(serializeCsv(rows, eol))).toEqual(rows);
          expect(fields(`﻿${serializeCsv(rows, eol)}${eol}`)).toEqual(rows);
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe('readCsvTable', () => {
  it('mapeia pelo nome, não pela posição, sem acento e sem caixa', () => {
    const t = readCsvTable('Valor,DESCRIÇÃO\n1.00,x\n', ['descricao', 'valor']);
    expect(t.rows[0]?.get('descricao')).toBe('x');
    expect(t.rows[0]?.get('valor')).toBe('1.00');
  });

  it('coluna obrigatória ausente → MISSING_COLUMN na linha 1', () => {
    expect(() => readCsvTable('date,title\n', ['date', 'title', 'amount'])).toThrow(
      expect.objectContaining({ code: 'MISSING_COLUMN', line: 1 }),
    );
  });

  it('número de campos errado → BAD_ROW com a linha', () => {
    expect(() => readCsvTable('a,b\n1,2\n3\n', ['a', 'b'])).toThrow(
      expect.objectContaining({ code: 'BAD_ROW', line: 3 }),
    );
  });

  it('arquivo vazio → EMPTY', () => {
    expect(() => readCsvTable('', ['a'])).toThrow(expect.objectContaining({ code: 'EMPTY' }));
  });
});
