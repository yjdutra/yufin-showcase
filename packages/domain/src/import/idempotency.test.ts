import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { nubankFixture } from '../../test/fixtures.ts';
import { type CivilDate, parseCivilDate } from '../civil-date.ts';
import { cents } from '../money.ts';
import { idempotencyKeys, prepareEntries } from './idempotency.ts';
import { parseNubankAccountCsv } from './nubank-account-csv.ts';
import { parseNubankAccountOfx } from './nubank-account-ofx.ts';
import { parseNubankCardCsv } from './nubank-card-csv.ts';
import type { ParsedAccountStatement, RawEntry } from './types.ts';

const card = (file: string, due = 'Nubank_2026-03-08.csv') =>
  parseNubankCardCsv(nubankFixture(file), { fileName: due });

describe('chaves v1 da fatura', () => {
  const keys = idempotencyKeys(card('fatura-fechada.csv'));

  it('linha comum: [vencimento, data, valor, título canônico, ordinal]', () => {
    expect(keys[0]).toBe('v1:["2026-03-08","2026-02-28",-1250,"PADARIA EXEMPLO",0]');
  });

  it('parcela: [vencimento, título sem sufixo, k, N, valor, ordinal], sem a data', () => {
    expect(keys[11]).toBe('v1:["2026-03-08","LOJA PARCELADA EXEMPLO",3,10,-10000,0]');
  });

  it('4 compras idênticas no mesmo dia → 4 chaves (ordinal 0..3)', () => {
    const cafe = keys.filter((k) => k.includes('CAFE EXEMPLO'));
    expect(cafe).toEqual(
      [0, 1, 2, 3].map((o) => `v1:["2026-03-08","2026-02-15",-800,"CAFE EXEMPLO",${o}]`),
    );
  });

  it('todas as chaves do arquivo são distintas', () => {
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('parcela redatada na reexportação mantém a chave; linha comum redatada não', () => {
    const a = idempotencyKeys(card('fatura-futura.csv', 'Nubank_2026-04-08.csv'));
    const b = idempotencyKeys(card('fatura-futura-reexportada.csv', 'Nubank_2026-04-08 (1).csv'));
    expect(b[0]).toBe(a[0]);
    expect(b[1]).toBe(a[1]);
    expect(b[2]).toBe(a[2]);
    expect(b).not.toContain(a[3]);
  });

  it('mesmo título em outra fatura → outra chave', () => {
    const other = idempotencyKeys(card('fatura-fechada.csv', 'Nubank_2026-04-08.csv'));
    expect(other.some((k) => keys.includes(k))).toBe(false);
  });
});

describe('chaves v1 da conta', () => {
  const csv = parseNubankAccountCsv(nubankFixture('conta.csv'));
  const ofx = parseNubankAccountOfx(nubankFixture('conta.ofx'));
  const sgml = parseNubankAccountOfx(nubankFixture('conta-sem-fechamento.ofx'));

  it('[uuid, sinal, ordinal]', () => {
    expect(idempotencyKeys(csv)[0]).toBe('v1:["0a1b2c3d-0000-4000-8000-000000000001","+",0]');
  });

  it('id compartilhado do Pix no crédito: o sinal separa as duas pernas', () => {
    const k = idempotencyKeys(csv);
    expect(k[1]).toBe('v1:["0a1b2c3d-0000-4000-8000-000000000002","+",0]');
    expect(k[2]).toBe('v1:["0a1b2c3d-0000-4000-8000-000000000002","-",0]');
  });

  it('CSV e OFX do mesmo mês → mesmas chaves (0 novas)', () => {
    expect(idempotencyKeys(ofx)).toEqual(idempotencyKeys(csv));
    expect(idempotencyKeys(sgml)).toEqual(idempotencyKeys(csv));
  });

  it('id repetido com o mesmo sinal → ordinal', () => {
    const e = (i: number): RawEntry => ({
      index: i,
      line: i + 2,
      date: parseCivilDate('2026-02-01'),
      amountCents: cents(-100),
      description: 'X',
      externalId: 'abc',
    });
    const st: ParsedAccountStatement = {
      format: 'nubank_account_csv',
      entity: 'checking',
      period: null,
      ledgerBalance: null,
      entries: [e(0), e(1)],
      warnings: [],
    };
    expect(idempotencyKeys(st)).toEqual(['v1:["abc","-",0]', 'v1:["abc","-",1]']);
  });

  it('prepareEntries junta chave e classificação', () => {
    const p = prepareEntries(csv);
    expect(p[3]).toMatchObject({
      idempotencyKey: 'v1:["0a1b2c3d-0000-4000-8000-000000000003","-",0]',
      classification: {
        lineClass: 'invoice_payment',
        kind: 'transfer',
        systemHint: 'pagamento_fatura',
      },
    });
    expect(p[4]?.classification.needsReview).toBe(true);
  });
});

describe('propriedades', () => {
  const date = fc
    .integer({ min: 1, max: 28 })
    .map((d) => parseCivilDate(`2026-02-${String(d).padStart(2, '0')}`));
  const entry = fc.record({
    date,
    amount: fc.integer({ min: -5, max: 5 }).filter((n) => n !== 0),
    title: fc.constantFrom(
      'Cafe',
      'Loja - Parcela 1/2',
      'Loja - Parcela 2/2',
      'Pix no Crédito - Fulano',
    ),
  });

  it('chaves distintas dentro de qualquer arquivo e estáveis na reexportação idêntica', () => {
    fc.assert(
      fc.property(fc.array(entry, { maxLength: 30 }), (rows) => {
        const content = `date,title,amount\n${rows.map((r) => `${r.date},${r.title},"${r.amount},00"`).join('\n')}\n`;
        const k1 = idempotencyKeys(
          parseNubankCardCsv(content, { fileName: 'Nubank_2026-03-08.csv' }),
        );
        const k2 = idempotencyKeys(
          parseNubankCardCsv(content, { fileName: 'Nubank_2026-03-08 (1).csv' }),
        );
        expect(new Set(k1).size).toBe(k1.length);
        expect(k2).toEqual(k1);
      }),
    );
  });

  it('arquivos de conta sobrepostos, em qualquer ordem, dão o mesmo conjunto de chaves', () => {
    const ids = fc.uniqueArray(fc.uuid(), { minLength: 1, maxLength: 20 });
    fc.assert(
      fc.property(ids, fc.nat(), fc.nat(), (uuids, a, b) => {
        const all: RawEntry[] = uuids.map((id, i) => ({
          index: i,
          line: i + 2,
          date: parseCivilDate('2026-02-01') as CivilDate,
          amountCents: cents(i % 2 === 0 ? -100 : 100),
          description: 'X',
          externalId: id,
        }));
        const cut1 = a % (all.length + 1);
        const cut2 = b % (all.length + 1);
        const st = (es: RawEntry[]): ParsedAccountStatement => ({
          format: 'nubank_account_csv',
          entity: 'checking',
          period: null,
          ledgerBalance: null,
          entries: es,
          warnings: [],
        });
        const f1 = idempotencyKeys(st(all.slice(0, Math.max(cut1, cut2))));
        const f2 = idempotencyKeys(st(all.slice(Math.min(cut1, cut2))));
        const union = (x: string[], y: string[]) => [...new Set([...x, ...y])].sort();
        expect(union(f1, f2)).toEqual(union(f2, f1));
        expect(union(f1, f2)).toEqual([...idempotencyKeys(st(all))].sort());
      }),
    );
  });
});
