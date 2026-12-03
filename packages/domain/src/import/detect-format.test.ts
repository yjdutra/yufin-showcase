import { describe, expect, it } from 'vitest';
import { nubankFixture } from '../../test/fixtures.ts';
import { detectStatementFormat, parseStatement } from './detect-format.ts';

describe('detectStatementFormat (pelo conteúdo)', () => {
  it.each([
    ['fatura-fechada.csv', 'nubank_card_csv'],
    ['fatura-antiga-category.csv', 'nubank_card_csv'],
    ['conta.csv', 'nubank_account_csv'],
    ['conta.ofx', 'ofx'],
    ['conta-sem-fechamento.ofx', 'ofx'],
  ])('%s → %s', (file, format) => {
    expect(detectStatementFormat(nubankFixture(file))).toBe(format);
  });

  it.each([
    ['BOM + CSV do cartão', '\uFEFFdate,title,amount\r\n', 'nubank_card_csv'],
    ['OFX 2.x XML', '<?xml version="1.0"?>\n<?OFX OFXHEADER="200"?>\n<OFX></OFX>', 'ofx'],
    ['texto qualquer', 'olá, mundo', null],
    ['vazio', '', null],
    ['CSV desconhecido', 'a,b,c\n1,2,3\n', null],
  ])('%s', (_l, content, format) => {
    expect(detectStatementFormat(content)).toBe(format);
  });
});

describe('parseStatement', () => {
  it('detecta e chama o parser certo', () => {
    const p = parseStatement({
      content: nubankFixture('fatura-fechada.csv'),
      fileName: 'Nubank_2026-03-08 (1).csv',
    });
    expect(p.format).toBe('nubank_card_csv');
    expect(p.entity).toBe('credit_card');
    const q = parseStatement({ content: nubankFixture('conta.ofx'), fileName: 'x.csv' });
    expect(q.format).toBe('ofx');
  });

  it.each([
    ['vazio', { content: '  ' }, 'EMPTY'],
    ['desconhecido', { content: 'a,b\n' }, 'UNKNOWN_FORMAT'],
    [
      'formato não bate',
      { content: nubankFixture('conta.csv'), format: 'ofx' as const },
      'FORMAT_MISMATCH',
    ],
  ])('erro: %s', (_l, input, code) => {
    expect(() => parseStatement(input)).toThrow(expect.objectContaining({ code }));
  });
});
