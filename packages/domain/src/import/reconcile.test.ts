import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { nubankFixture } from '../../test/fixtures.ts';
import { parseCivilDate } from '../civil-date.ts';
import { cents } from '../money.ts';
import { prepareEntries } from './idempotency.ts';
import { parseNubankAccountCsv } from './nubank-account-csv.ts';
import { parseNubankCardCsv } from './nubank-card-csv.ts';
import {
  type LinkableLine,
  linkRelatedLines,
  reconcileTransfers,
  type TransferLeg,
} from './reconcile.ts';

const leg = (
  id: string,
  entity: TransferLeg['entity'],
  date: string,
  amount: number,
  hint: TransferLeg['systemHint'] = 'pagamento_fatura',
): TransferLeg => ({
  id,
  entity,
  date: parseCivilDate(date),
  amountCents: cents(amount),
  ...(hint ? { systemHint: hint } : {}),
});

describe('reconcileTransfers (pagamento de fatura)', () => {
  it.each([
    ['mesmo dia', '2026-02-09', '2026-02-09', 0],
    ['conta 3 dias antes', '2026-02-06', '2026-02-09', 3],
    ['conta 3 dias depois', '2026-02-12', '2026-02-09', 3],
    ['virada de mês', '2026-01-30', '2026-02-02', 3],
    ['virada de ano', '2026-12-31', '2027-01-02', 2],
  ])('pareia: %s', (_l, accountDate, cardDate, days) => {
    const r = reconcileTransfers([
      leg('a', 'checking', accountDate, -250000),
      leg('c', 'credit_card', cardDate, 250000),
    ]);
    expect(r.pairs).toEqual([
      { checkingLegId: 'a', cardLegId: 'c', daysApart: days, amountCents: 250000 },
    ]);
    expect(r.unmatched).toEqual([]);
  });

  it.each([
    [
      '4 dias',
      [leg('a', 'checking', '2026-02-05', -100), leg('c', 'credit_card', '2026-02-09', 100)],
    ],
    [
      'valor diferente (1 centavo)',
      [leg('a', 'checking', '2026-02-09', -100), leg('c', 'credit_card', '2026-02-09', 101)],
    ],
    [
      'sinais trocados',
      [leg('a', 'checking', '2026-02-09', 100), leg('c', 'credit_card', '2026-02-09', -100)],
    ],
    ['pagamento parcial sem par', [leg('a', 'checking', '2026-02-09', -50)]],
  ])('não pareia: %s', (_l, legs) => {
    expect(reconcileTransfers(legs).pairs).toEqual([]);
  });

  it('dois pagamentos iguais no mês: cada um com o mais próximo', () => {
    const r = reconcileTransfers([
      leg('a1', 'checking', '2026-02-05', -100),
      leg('a2', 'checking', '2026-02-20', -100),
      leg('c2', 'credit_card', '2026-02-21', 100),
      leg('c1', 'credit_card', '2026-02-05', 100),
    ]);
    expect(r.pairs.map((p) => [p.checkingLegId, p.cardLegId])).toEqual([
      ['a1', 'c1'],
      ['a2', 'c2'],
    ]);
  });

  it('o mais próximo vence quando um candidato também serve a outro', () => {
    const r = reconcileTransfers([
      leg('a1', 'checking', '2026-02-09', -100),
      leg('a2', 'checking', '2026-02-11', -100),
      leg('c1', 'credit_card', '2026-02-09', 100),
    ]);
    expect(r.pairs.map((p) => [p.checkingLegId, p.cardLegId])).toEqual([['a1', 'c1']]);
    expect(r.unmatched).toEqual(['a2']);
  });

  it('dois candidatos à mesma distância: não pareia e avisa', () => {
    const r = reconcileTransfers([
      leg('a', 'checking', '2026-02-09', -100),
      leg('c1', 'credit_card', '2026-02-08', 100),
      leg('c2', 'credit_card', '2026-02-10', 100),
    ]);
    expect(r.pairs).toEqual([]);
    expect(r.warnings).toEqual([
      expect.objectContaining({ code: 'AMBIGUOUS_TRANSFER', lineIds: ['a', 'c1', 'c2'] }),
    ]);
    expect([...r.unmatched].sort()).toEqual(['a', 'c1', 'c2']);
  });

  it('aceita lineClass no lugar de systemHint', () => {
    const r = reconcileTransfers([
      {
        id: 'a',
        entity: 'checking',
        date: parseCivilDate('2026-02-09'),
        amountCents: cents(-100),
        lineClass: 'invoice_payment',
      },
      {
        id: 'c',
        entity: 'credit_card',
        date: parseCivilDate('2026-02-09'),
        amountCents: cents(100),
        lineClass: 'invoice_payment',
      },
    ]);
    expect(r.pairs).toHaveLength(1);
  });

  it('pernas de Pix no crédito ficam de fora (sem par e sem aviso)', () => {
    const r = reconcileTransfers([
      leg('p1', 'checking', '2026-02-05', 100000, 'pix_credito'),
      leg('p2', 'credit_card', '2026-02-05', -114000, 'pix_credito'),
    ]);
    expect(r).toEqual({ pairs: [], unmatched: [], warnings: [] });
  });

  it('fixtures: o pagamento da conta casa com o "Pagamento recebido" da fatura', () => {
    const acc = prepareEntries(parseNubankAccountCsv(nubankFixture('conta.csv')));
    const card = prepareEntries(
      parseNubankCardCsv(nubankFixture('fatura-fechada.csv'), {
        fileName: 'Nubank_2026-03-08.csv',
      }),
    );
    const legs: TransferLeg[] = [
      ...acc.map((e) => ({
        id: `a${e.index}`,
        entity: 'checking' as const,
        date: e.date,
        amountCents: e.amountCents,
        ...(e.classification.systemHint ? { systemHint: e.classification.systemHint } : {}),
      })),
      ...card.map((e) => ({
        id: `c${e.index}`,
        entity: 'credit_card' as const,
        date: e.date,
        amountCents: e.amountCents,
        ...(e.classification.systemHint ? { systemHint: e.classification.systemHint } : {}),
      })),
    ];
    expect(reconcileTransfers(legs).pairs).toEqual([
      { checkingLegId: 'a3', cardLegId: 'c17', daysApart: 0, amountCents: 250000 },
    ]);
  });

  it('propriedade: o resultado não depende da ordem das pernas', () => {
    const arbLeg = fc.record({
      entity: fc.constantFrom('checking' as const, 'credit_card' as const),
      day: fc.integer({ min: 1, max: 12 }),
      amount: fc.constantFrom(100, 200),
    });
    fc.assert(
      fc.property(
        fc.array(arbLeg, { maxLength: 10 }),
        fc.infiniteStream(fc.nat()),
        (raw, seeds) => {
          const legs = raw.map((l, i) =>
            leg(
              `l${i}`,
              l.entity,
              `2026-02-${String(l.day).padStart(2, '0')}`,
              l.entity === 'checking' ? -l.amount : l.amount,
            ),
          );
          const it = seeds[Symbol.iterator]();
          const shuffled = [...legs].sort(() => ((it.next().value as number) % 3) - 1);
          const norm = (r: ReturnType<typeof reconcileTransfers>) =>
            JSON.stringify([
              r.pairs.map((p) => `${p.checkingLegId}-${p.cardLegId}`).sort(),
              [...r.unmatched].sort(),
            ]);
          expect(norm(reconcileTransfers(shuffled))).toBe(norm(reconcileTransfers(legs)));
        },
      ),
    );
  });
});

const line = (id: string, date: string, amount: number, description: string): LinkableLine => ({
  id,
  date: parseCivilDate(date),
  amountCents: cents(amount),
  description,
});

describe('linkRelatedLines', () => {
  it('IOF liga à compra de mesmo título no mesmo dia', () => {
    const r = linkRelatedLines([
      line('p', '2026-02-14', -5000, 'Servico Nuvem Exemplo'),
      line('i', '2026-02-14', -175, 'IOF de "Servico Nuvem Exemplo"'),
    ]);
    expect(r.links).toEqual([{ lineId: 'i', relatedId: 'p', relation: 'iof' }]);
  });

  it('duas compras idênticas e dois IOFs → um IOF para cada', () => {
    const r = linkRelatedLines([
      line('p1', '2026-02-14', -5000, 'Servico'),
      line('p2', '2026-02-14', -5000, 'Servico'),
      line('i1', '2026-02-14', -175, 'IOF de "Servico"'),
      line('i2', '2026-02-14', -175, 'IOF de "Servico"'),
    ]);
    expect(r.links.map((l) => [l.lineId, l.relatedId])).toEqual([
      ['i1', 'p1'],
      ['i2', 'p2'],
    ]);
  });

  it('IOF com duas compras diferentes no mesmo dia → ambíguo', () => {
    const r = linkRelatedLines([
      line('p1', '2026-02-14', -5000, 'Servico'),
      line('p2', '2026-02-14', -7000, 'Servico'),
      line('i', '2026-02-14', -175, 'IOF de "Servico"'),
    ]);
    expect(r.links).toEqual([]);
    expect(r.warnings[0]?.code).toBe('AMBIGUOUS_RELATED');
  });

  it.each([
    [
      'total, mesmo dia',
      [
        line('p', '2026-02-10', -3000, '99food *Restaurante'),
        line('e', '2026-02-12', 3000, 'Estorno de "99food *Restaurante" (99 Food)'),
      ],
      'p',
    ],
    [
      'parcial',
      [line('p', '2026-02-10', -3000, 'Loja'), line('e', '2026-02-12', 1000, 'Estorno de "Loja"')],
      'p',
    ],
    [
      'prefere valor igual',
      [
        line('p1', '2026-02-11', -5000, 'Loja'),
        line('p2', '2026-02-01', -3000, 'Loja'),
        line('e', '2026-02-12', 3000, 'Estorno de "Loja"'),
      ],
      'p2',
    ],
    [
      'original em fatura anterior',
      [line('p', '2025-12-20', -3000, 'Loja'), line('e', '2026-02-12', 3000, 'Estorno de "Loja"')],
      'p',
    ],
    [
      'título com outra caixa/acento',
      [
        line('p', '2026-02-10', -3000, 'Café Exemplo'),
        line('e', '2026-02-12', 3000, 'Estorno de "CAFE EXEMPLO"'),
      ],
      'p',
    ],
    [
      'compra parcelada (sem o sufixo)',
      [
        line('p', '2026-02-01', -3000, 'Loja - Parcela 1/3'),
        line('e', '2026-02-12', 3000, 'Estorno de "Loja"'),
      ],
      'p',
    ],
  ])('estorno: %s', (_l, lines, related) => {
    expect(linkRelatedLines(lines).links).toEqual([
      { lineId: 'e', relatedId: related, relation: 'refund' },
    ]);
  });

  it.each([
    ['sem original', [line('e', '2026-02-12', 3000, 'Estorno de "Loja"')]],
    [
      'original depois do estorno',
      [line('p', '2026-02-13', -3000, 'Loja'), line('e', '2026-02-12', 3000, 'Estorno de "Loja"')],
    ],
    [
      'estorno maior que a compra',
      [line('p', '2026-02-10', -1000, 'Loja'), line('e', '2026-02-12', 3000, 'Estorno de "Loja"')],
    ],
  ])('estorno sem vínculo: %s', (_l, lines) => {
    const r = linkRelatedLines(lines);
    expect(r.links).toEqual([]);
    expect(r.warnings[0]?.code).toBe('RELATED_NOT_FOUND');
  });

  it('fixture da fatura: IOF e estorno ligados', () => {
    const card = parseNubankCardCsv(nubankFixture('fatura-fechada.csv'), {
      fileName: 'Nubank_2026-03-08.csv',
    });
    const r = linkRelatedLines(
      card.entries.map((e) => ({
        id: `c${e.index}`,
        date: e.date,
        amountCents: e.amountCents,
        description: e.description,
      })),
    );
    expect(r.links).toEqual([
      { lineId: 'c10', relatedId: 'c9', relation: 'refund' },
      { lineId: 'c8', relatedId: 'c7', relation: 'iof' },
    ]);
  });
});
