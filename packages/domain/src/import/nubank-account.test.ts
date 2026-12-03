import { describe, expect, it } from 'vitest';
import { nubankFixture } from '../../test/fixtures.ts';
import { type CivilDate, parseCivilDate } from '../civil-date.ts';
import { sumCents } from '../money.ts';
import {
  parseBrDate,
  parseNubankAccountCsv,
  periodFromAccountFileName,
} from './nubank-account-csv.ts';
import { parseNubankAccountOfx, parseOfxDate } from './nubank-account-ofx.ts';

const d = (s: string): CivilDate => parseCivilDate(s);

describe('parseBrDate', () => {
  it.each([
    ['01/02/2026', '2026-02-01'],
    ['29/02/2028', '2028-02-29'],
    ['31/12/2026', '2026-12-31'],
    ['29/02/2026', null],
    ['31/04/2026', null],
    ['1/2/2026', null],
    ['2026-02-01', null],
  ])('%s → %s', (s, expected) => {
    expect(parseBrDate(s)).toBe(expected);
  });
});

describe('periodFromAccountFileName', () => {
  it.each([
    ['NU_123456_01SET2026_30SET2026.csv', { start: '2026-09-01', end: '2026-09-30' }],
    ['NU_123456_01FEV2028_29FEV2028.ofx', { start: '2028-02-01', end: '2028-02-29' }],
    ['NU_123456_01DEZ2026_31DEZ2026 (1).csv', { start: '2026-12-01', end: '2026-12-31' }],
    ['NU_123456_01FEV2026_29FEV2026.csv', null],
    ['NU_123456_01XYZ2026_30SET2026.csv', null],
    ['extrato.csv', null],
  ])('%s', (name, expected) => {
    expect(periodFromAccountFileName(name)).toEqual(expected);
  });
});

describe('parseNubankAccountCsv', () => {
  const p = parseNubankAccountCsv(nubankFixture('conta.csv'), {
    fileName: 'NU_000000000_01FEV2026_28FEV2026.csv',
  });

  it('lê data, valor no sentido da conta, identificador e descrição', () => {
    expect(p.entries).toHaveLength(7);
    expect(p.entries[0]).toMatchObject({
      index: 0,
      line: 2,
      date: '2026-02-02',
      amountCents: 650000,
      externalId: '0a1b2c3d-0000-4000-8000-000000000001',
    });
    expect(p.entries[3]).toMatchObject({
      amountCents: -250000,
      description: 'Pagamento de fatura',
    });
    expect(p.period).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(p.ledgerBalance).toBeNull();
  });

  it('identificador não é único (Pix no crédito compartilha o id)', () => {
    const ids = p.entries.map((e) => e.externalId);
    expect(new Set(ids).size).toBe(6);
    expect(p.entries[1]?.externalId).toBe(p.entries[2]?.externalId);
  });

  it.each([
    ['data inválida', 'Data,Valor,Identificador,Descrição\n29/02/2026,1.00,a,X\n', 'BAD_DATE'],
    ['valor inválido', 'Data,Valor,Identificador,Descrição\n01/02/2026,1.001,a,X\n', 'BAD_AMOUNT'],
    ['identificador vazio', 'Data,Valor,Identificador,Descrição\n01/02/2026,1.00,,X\n', 'BAD_ROW'],
    ['coluna faltando', 'Data,Valor,Descrição\n01/02/2026,1.00,X\n', 'MISSING_COLUMN'],
  ])('erro: %s', (_l, text, code) => {
    expect(() => parseNubankAccountCsv(text)).toThrow(expect.objectContaining({ code }));
  });

  it('aceita valor com vírgula decimal', () => {
    const q = parseNubankAccountCsv(
      'Data,Valor,Identificador,Descrição\n01/02/2026,"-1.234,56",A,X\n',
    );
    expect(q.entries[0]).toMatchObject({ amountCents: -123456, externalId: 'a' });
  });
});

describe('parseOfxDate', () => {
  it.each([
    ['20260901', '2026-09-01'],
    ['20260901000000[-3:BRT]', '2026-09-01'],
    ['20260930235959[-3:BRT]', '2026-09-30'],
    ['20260901020000[0:GMT]', '2026-08-31'],
    ['20260901030000[0:GMT]', '2026-09-01'],
    ['20260901020000.000[+0:UTC]', '2026-08-31'],
    ['20260101010000[+1:CET]', '2025-12-31'],
    ['20260901120000', '2026-09-01'],
    ['20280229000000[-3:BRT]', '2028-02-29'],
    ['20260901[-3:BRT]', '2026-09-01'],
  ])('%s → %s', (s, expected) => {
    expect(parseOfxDate(s)).toBe(expected);
  });

  it.each(['20260230', '2026-09-01', '202609', '20260901250000[-3]', 'x'])('rejeita %s', (s) => {
    expect(() => parseOfxDate(s)).toThrow(RangeError);
  });
});

describe('parseNubankAccountOfx', () => {
  const csv = parseNubankAccountCsv(nubankFixture('conta.csv'));
  const ofx = parseNubankAccountOfx(nubankFixture('conta.ofx'));
  const sgml = parseNubankAccountOfx(nubankFixture('conta-sem-fechamento.ofx'));

  it('mesmos lançamentos que o CSV do mês (data, valor, id sem :reversal, descrição)', () => {
    const strip = (e: (typeof csv.entries)[number]) => [
      e.date,
      e.amountCents,
      e.externalId,
      e.description,
    ];
    expect(ofx.entries.map(strip)).toEqual(csv.entries.map(strip));
    expect(sgml.entries.map(strip)).toEqual(csv.entries.map(strip));
  });

  it('guarda o FITID original quando tinha :reversal', () => {
    expect(ofx.entries[2]).toMatchObject({
      externalId: '0a1b2c3d-0000-4000-8000-000000000002',
      rawExternalId: '0a1b2c3d-0000-4000-8000-000000000002:reversal',
      trnType: 'DEBIT',
    });
  });

  it('LEDGERBAL/DTASOF e período', () => {
    expect(ofx.ledgerBalance).toEqual({ date: '2026-02-28', cents: 611234 });
    expect(sgml.ledgerBalance).toEqual(ofx.ledgerBalance);
    expect(ofx.period).toEqual({ start: '2026-02-01', end: '2026-02-28' });
  });

  it('cadeia de saldo: saldo final − Σ do mês = saldo inicial', () => {
    const sum = sumCents(ofx.entries.map((e) => e.amountCents));
    expect(611234 - sum).toBe(205000);
  });

  it('entidades básicas decodificadas', () => {
    const text = nubankFixture('conta.ofx').replace(
      '<MEMO>Pagamento de fatura</MEMO>',
      '<MEMO>Pagamento &amp; fatura &#233; &lt;x&gt;</MEMO>',
    );
    expect(parseNubankAccountOfx(text).entries[3]?.description).toBe('Pagamento & fatura é <x>');
  });

  it.each([
    ['DOCTYPE', '<!DOCTYPE ofx [<!ENTITY x SYSTEM "file:///etc/passwd">]>\n'],
    ['ENTITY', '<!ENTITY x "y">\n'],
  ])('rejeita %s (UNSAFE_OFX)', (_l, prefix) => {
    const text = nubankFixture('conta.ofx').replace('<OFX>', `${prefix}<OFX>`);
    expect(() => parseNubankAccountOfx(text)).toThrow(
      expect.objectContaining({ code: 'UNSAFE_OFX' }),
    );
  });

  it('comentário é permitido', () => {
    const text = nubankFixture('conta.ofx').replace('<OFX>', '<OFX>\n<!-- comentário -->');
    expect(parseNubankAccountOfx(text).entries).toHaveLength(7);
  });

  it('limite de tamanho', () => {
    expect(() => parseNubankAccountOfx(nubankFixture('conta.ofx'), { maxChars: 1000 })).toThrow(
      expect.objectContaining({ code: 'TOO_LARGE' }),
    );
  });

  it.each([
    ['sem <OFX>', 'OFXHEADER:100\n', 'MALFORMED_OFX'],
    ['sem STMTRS', '<OFX><SIGNONMSGSRSV1></SIGNONMSGSRSV1></OFX>', 'MALFORMED_OFX'],
    [
      'cartão',
      '<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>',
      'UNSUPPORTED',
    ],
    ['fechamento sem abertura', '<OFX></STMTRS></OFX>', 'MALFORMED_OFX'],
    ['< solto', '<OFX><STMTRS>< </STMTRS></OFX>', 'MALFORMED_OFX'],
    [
      'FITID ausente',
      '<OFX><STMTRS><BANKTRANLIST><STMTTRN><DTPOSTED>20260201<TRNAMT>1.00<MEMO>x</STMTTRN></BANKTRANLIST></STMTRS></OFX>',
      'BAD_ROW',
    ],
    [
      'valor inválido',
      '<OFX><STMTRS><BANKTRANLIST><STMTTRN><DTPOSTED>20260201<TRNAMT>1.001<FITID>a</STMTTRN></BANKTRANLIST></STMTRS></OFX>',
      'BAD_AMOUNT',
    ],
    [
      'data inválida',
      '<OFX><STMTRS><BANKTRANLIST><STMTTRN><DTPOSTED>20260230<TRNAMT>1.00<FITID>a</STMTTRN></BANKTRANLIST></STMTRS></OFX>',
      'BAD_DATE',
    ],
  ])('erro: %s', (_l, text, code) => {
    expect(() => parseNubankAccountOfx(text)).toThrow(expect.objectContaining({ code }));
  });

  it('folha SGML vazia não engole as irmãs', () => {
    const text =
      '<OFX><STMTRS><BANKTRANLIST><STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>20260201\n<TRNAMT>-1,50\n<MEMO>\n<FITID>abc\n</STMTTRN></BANKTRANLIST></STMTRS></OFX>';
    expect(parseNubankAccountOfx(text).entries).toEqual([
      {
        index: 0,
        line: 1,
        date: d('2026-02-01'),
        amountCents: -150,
        description: '',
        externalId: 'abc',
        trnType: 'DEBIT',
      },
    ]);
  });
});
