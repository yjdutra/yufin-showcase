import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays, parseCivilDate } from '../civil-date.ts';
import {
  costBasisPoints,
  type PixCostLine,
  payeeMatches,
  pixCreditCost,
} from './pix-credit-cost.ts';

const DEPOSIT =
  'Valor adicionado na conta por cartão de crédito - Valor adicionado para Pix no Crédito';
const sentTo = (name: string) =>
  `Transferência enviada pelo Pix - ${name} - •••.123.456-•• - BANCO EXEMPLO S.A. (0001) Agência: 1 Conta: 1234-5`;

let seq = 0;
/** Par da conta: "Valor adicionado…" (+P) e o Pix enviado (−P), mesmo dia e mesmo id externo. */
const pixPair = (date: string, principal: number, name = 'FULANO DE TAL'): PixCostLine[] => {
  const ext = `ext-${++seq}`;
  return [
    { id: `a${seq}d`, date, amountCents: principal, description: DEPOSIT, externalId: ext },
    { id: `a${seq}p`, date, amountCents: -principal, description: sentTo(name), externalId: ext },
  ];
};
const cardPix = (date: string, amount: number, name = 'Fulano de Tal', inst = ''): PixCostLine => ({
  id: `c${++seq}`,
  date,
  amountCents: -amount,
  description: `Pix no Crédito - ${name}${inst}`,
});
const credit = (date: string, amount: number): PixCostLine => ({
  id: `a${++seq}c`,
  date,
  amountCents: amount,
  description: 'Crédito em conta',
});
const limit = (date: string, amount: number, inst = ''): PixCostLine => ({
  id: `c${++seq}`,
  date,
  amountCents: -amount,
  description: `Limite convertido em saldo na sua conta do Nubank${inst}`,
});

describe('costBasisPoints', () => {
  it.each([
    [0, 1000, 0],
    [140, 1000, 1400],
    [1, 3, 3333],
    [2, 3, 6667],
    [1, 40000, 0],
    [1, 20000, 1],
    [-1, 20000, -1],
    [5, 0, 0],
  ])('custo %i sobre %i = %i bps (meio para longe do zero)', (c, p, bps) => {
    expect(costBasisPoints(c, p)).toBe(bps);
  });
});

describe('payeeMatches', () => {
  it.each([
    ['FULANO DE TAL', 'FULANO DE TAL', true],
    ['FULANO DE TAL SOUZA', 'FULANO DE TAL', true],
    ['FULANO DE TAL', 'FULANO DE TAL SOUZA', true],
    ['FULANO', 'FULANO DE TAL', false],
    ['FULANO DE TAL', 'BELTRANO DE TAL', false],
    ['', '', false],
  ])('%j × %j → %s', (a, b, ok) => {
    expect(payeeMatches(a, b)).toBe(ok);
  });
});

describe('pixCreditCost: casamento', () => {
  it('à vista: principal, total no cartão, custo e %', () => {
    const r = pixCreditCost({
      account: pixPair('2026-02-05', 100000),
      card: [cardPix('2026-02-08', 111300)],
    });
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({
      source: 'pix_credit',
      date: '2026-02-05',
      month: '2026-02',
      payeeKey: 'PIX:FULANO DE TAL',
      payee: 'FULANO DE TAL',
      principalCents: 100000,
      cardTotalCents: 111300,
      costCents: 11300,
      costBps: 1130,
      installments: 1,
      observedInstallments: 1,
      estimated: false,
      firstCardDate: '2026-02-08',
      daysToCard: 3,
    });
    expect(r.unmatched).toEqual({ account: [], card: [] });
    expect(r.stats).toMatchObject({ accountPixPairs: 1, matchedPix: 1, cardPixSeries: 1 });
    expect(r.assumptions.length).toBeGreaterThan(0);
  });

  it('parcelado em 3 (uma parcela por fatura; a 1ª com 1 centavo a mais)', () => {
    const r = pixCreditCost({
      account: pixPair('2026-01-20', 90000),
      card: [
        cardPix('2026-03-01', 39333, 'Fulano de Tal', ' - 3/3'),
        cardPix('2026-01-20', 39334, 'Fulano de Tal', ' - 1/3'),
        cardPix('2026-02-01', 39333, 'Fulano de Tal', ' - 2/3'),
      ],
    });
    expect(r.items[0]).toMatchObject({
      cardTotalCents: 118000,
      costCents: 28000,
      costBps: 3111,
      installments: 3,
      observedInstallments: 3,
      estimated: false,
    });
    expect(r.items[0]?.cardLineIds).toHaveLength(3);
  });

  it('parcelas futuras ainda não importadas são estimadas', () => {
    const r = pixCreditCost({
      account: pixPair('2026-09-14', 16000),
      card: [cardPix('2026-10-09', 6400, 'Fulano de Tal', ' - 1/3')],
    });
    expect(r.items[0]).toMatchObject({
      cardTotalCents: 19200,
      observedInstallments: 1,
      installments: 3,
      estimated: true,
      daysToCard: 25,
    });
    expect(r.warnings).toHaveLength(1);
  });

  it('parcela anterior faltante: a janela estica 31 dias por parcela', () => {
    const r = pixCreditCost({
      account: pixPair('2026-01-10', 10000),
      card: [cardPix('2026-03-01', 5600, 'Fulano de Tal', ' - 2/2')],
    });
    expect(r.items[0]).toMatchObject({ cardTotalCents: 11200, estimated: true });
  });

  it('nome truncado no cartão casa por prefixo', () => {
    const r = pixCreditCost({
      account: pixPair('2026-02-05', 5000, 'EMPRESA EXEMPLO DE SERVICOS GERAIS LTDA'),
      card: [cardPix('2026-02-08', 5400, 'Empresa Exemplo de Servicos Ger')],
    });
    expect(r.stats.matchedPix).toBe(1);
    expect(r.items[0]?.payeeKey).toBe('PIX:EMPRESA EXEMPLO DE SERVICOS GERAIS LTDA');
  });

  it.each([
    ['favorecido diferente', '2026-02-08', 5400, 'Beltrano Exemplo'],
    ['cartão antes do Pix', '2026-02-04', 5400, 'Fulano de Tal'],
    ['32 dias depois', '2026-03-09', 5400, 'Fulano de Tal'],
    ['cartão menor que o principal', '2026-02-08', 4999, 'Fulano de Tal'],
    ['acréscimo acima de 25% à vista', '2026-02-08', 6251, 'Fulano de Tal'],
  ])('não casa: %s', (_l, cardDate, amount, name) => {
    const r = pixCreditCost({
      account: pixPair('2026-02-05', 5000),
      card: [cardPix(cardDate, amount, name)],
    });
    expect(r.items).toEqual([]);
    expect(r.unmatched.account).toHaveLength(1);
    expect(r.unmatched.account[0]?.reason).toBe('no_card_match');
    expect(r.unmatched.card).toHaveLength(1);
  });

  it.each([
    ['exatamente 25% à vista', 6250, ''],
    ['31 dias depois', 5400, ''],
  ])('casa no limite: %s', (_l, amount) => {
    const cardDate = amount === 5400 ? '2026-03-08' : '2026-02-08';
    const r = pixCreditCost({
      account: pixPair('2026-02-05', 5000),
      card: [cardPix(cardDate, amount)],
    });
    expect(r.stats.matchedPix).toBe(1);
  });

  it('dois Pix iguais com a mesma data no cartão: o mais próximo leva o menor total', () => {
    const r = pixCreditCost({
      account: [...pixPair('2026-06-25', 10000), ...pixPair('2026-07-05', 10000)],
      card: [cardPix('2026-07-10', 11500), cardPix('2026-07-10', 11200)],
    });
    expect(r.items.map((i) => [i.date, i.cardTotalCents])).toEqual([
      ['2026-06-25', 11500],
      ['2026-07-05', 11200],
    ]);
  });

  it('Pix enviado sem "Valor adicionado" saiu do saldo: ignorado', () => {
    const pair = pixPair('2026-02-05', 5000);
    const r = pixCreditCost({ account: [pair[1] as PixCostLine], card: [] });
    expect(r.stats.accountPixPairs).toBe(0);
    expect(r.unmatched.account).toEqual([]);
  });

  it('"Valor adicionado" sem o Pix enviado vai para não casados', () => {
    const pair = pixPair('2026-02-05', 5000);
    const r = pixCreditCost({ account: [pair[0] as PixCostLine], card: [] });
    expect(r.unmatched.account).toEqual([
      {
        reason: 'deposit_without_pix',
        date: '2026-02-05',
        principalCents: 5000,
        payee: null,
        accountLineIds: [pair[0]?.id],
      },
    ]);
  });

  it('prefere o Pix enviado com o mesmo id externo', () => {
    const [dep, pix] = pixPair('2026-02-05', 5000, 'FULANO DE TAL') as [PixCostLine, PixCostLine];
    const other: PixCostLine = {
      ...pix,
      id: 'outro',
      externalId: 'x',
      description: sentTo('BELTRANO EXEMPLO'),
    };
    const r = pixCreditCost({ account: [dep, other, pix], card: [cardPix('2026-02-08', 5400)] });
    expect(r.items[0]?.accountLineIds).toEqual([dep.id, pix.id]);
  });

  it('virada de ano', () => {
    const r = pixCreditCost({
      account: pixPair('2026-12-28', 10000),
      card: [cardPix('2027-01-08', 11000)],
    });
    expect(r.items[0]).toMatchObject({ month: '2026-12', daysToCard: 11 });
  });

  it('linha de Pix no crédito com valor ≥ 0 é ignorada com aviso', () => {
    const r = pixCreditCost({
      account: [],
      card: [{ ...cardPix('2026-02-08', 100), amountCents: 100 }],
    });
    expect(r.stats.cardPixSeries).toBe(0);
    expect(r.warnings).toHaveLength(1);
  });
});

describe('pixCreditCost: limite convertido', () => {
  it('"Crédito em conta" × "Limite convertido" à vista e em 2x; crédito pequeno sobra sem erro', () => {
    const r = pixCreditCost({
      account: [
        credit('2026-07-03', 120000),
        credit('2026-09-02', 30000),
        credit('2026-09-29', 2100),
      ],
      card: [
        limit('2026-07-10', 133000),
        limit('2026-09-08', 18000, ' - 1/2'),
        limit('2026-10-01', 18000, ' - 2/2'),
      ],
    });
    expect(r.items.map((i) => [i.source, i.payee, i.principalCents, i.cardTotalCents])).toEqual([
      ['limit_conversion', 'LIMITE CONVERTIDO EM SALDO', 120000, 133000],
      ['limit_conversion', 'LIMITE CONVERTIDO EM SALDO', 30000, 36000],
    ]);
    expect(r.unmatched).toEqual({ account: [], card: [] });
    expect(r.stats).toMatchObject({ accountCredits: 3, cardLimitSeries: 2, matchedLimit: 2 });
  });

  it('limite não casa com Pix e vice-versa', () => {
    const r = pixCreditCost({
      account: [...pixPair('2026-02-05', 5000)],
      card: [limit('2026-02-08', 5400)],
    });
    expect(r.items).toEqual([]);
  });
});

describe('pixCreditCost: agregados', () => {
  it('por mês (data do Pix) e por favorecido', () => {
    const r = pixCreditCost({
      account: [
        ...pixPair('2026-01-31', 10000, 'FULANO DE TAL'),
        ...pixPair('2026-02-01', 20000, 'FULANO DE TAL'),
        ...pixPair('2026-02-10', 5000, 'BELTRANO EXEMPLO'),
      ],
      card: [
        cardPix('2026-02-08', 11000),
        cardPix('2026-02-08', 21000),
        cardPix('2026-02-10', 5500, 'Beltrano Exemplo'),
      ],
    });
    expect(
      r.byMonth.map((m) => [m.month, m.count, m.principalCents, m.costCents, m.costBps]),
    ).toEqual([
      ['2026-01', 1, 10000, 1000, 1000],
      ['2026-02', 2, 25000, 1500, 600],
    ]);
    expect(r.byPayee.map((p) => [p.payeeKey, p.count, p.costCents])).toEqual([
      ['PIX:FULANO DE TAL', 2, 2000],
      ['PIX:BELTRANO EXEMPLO', 1, 500],
    ]);
    expect(r.totals).toEqual({
      count: 3,
      principalCents: 35000,
      cardTotalCents: 37500,
      costCents: 2500,
      costBps: 714,
    });
  });

  it('propriedade: cada lado casa no máximo uma vez e os totais fecham', () => {
    const arbOp = fc.record({
      day: fc.integer({ min: 0, max: 60 }),
      principal: fc.integer({ min: 100, max: 200000 }),
      markupBps: fc.integer({ min: 0, max: 3000 }),
      lag: fc.integer({ min: -3, max: 40 }),
      name: fc.constantFrom('FULANO DE TAL', 'BELTRANO EXEMPLO', 'CICLANA MODELO'),
    });
    fc.assert(
      fc.property(fc.array(arbOp, { maxLength: 12 }), (ops) => {
        const start = parseCivilDate('2026-01-01');
        const account: PixCostLine[] = [];
        const card: PixCostLine[] = [];
        for (const op of ops) {
          const d = addDays(start, op.day);
          account.push(...pixPair(d, op.principal, op.name));
          const total = op.principal + Math.floor((op.principal * op.markupBps) / 10000);
          card.push(cardPix(addDays(d, op.lag), total, op.name));
        }
        const r = pixCreditCost({ account, card });
        const accIds = r.items.flatMap((i) => i.accountLineIds);
        const cardIds = r.items.flatMap((i) => i.cardLineIds);
        expect(new Set(accIds).size).toBe(accIds.length);
        expect(new Set(cardIds).size).toBe(cardIds.length);
        expect(r.items.length + r.unmatched.account.length).toBe(ops.length);
        expect(r.items.length + r.unmatched.card.length).toBe(ops.length);
        const cost = r.items.reduce((a, i) => a + i.costCents, 0);
        expect(r.totals.costCents).toBe(cost);
        expect(r.byMonth.reduce((a, m) => a + m.costCents, 0)).toBe(cost);
        expect(r.byPayee.reduce((a, m) => a + m.costCents, 0)).toBe(cost);
        for (const i of r.items) {
          expect(i.costCents).toBeGreaterThanOrEqual(0);
          expect(i.daysToCard).toBeGreaterThanOrEqual(0);
          expect(i.daysToCard).toBeLessThanOrEqual(31);
        }
      }),
    );
  });
});
