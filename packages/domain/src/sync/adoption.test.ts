import { describe, expect, it } from 'vitest';
import { type CivilDate, parseCivilDate } from '../civil-date.ts';
import { type Cents, cents } from '../money.ts';
import { type AdoptionExisting, type AdoptionIncoming, planAdoption } from './adoption.ts';

const d = (s: string): CivilDate => parseCivilDate(s);
const c = (n: number): Cents => cents(n);

const inc = (
  externalId: string,
  date: string,
  amount: number,
  extra: Partial<AdoptionIncoming> = {},
): AdoptionIncoming => ({
  externalId,
  accountId: 'conta',
  date: d(date),
  amountCents: c(amount),
  ...extra,
});

const ex = (
  id: string,
  date: string,
  amount: number,
  extra: Partial<AdoptionExisting> = {},
): AdoptionExisting => ({
  id,
  accountId: 'conta',
  date: d(date),
  amountCents: c(amount),
  externalId: null,
  ...extra,
});

const pairs = (p: ReturnType<typeof planAdoption>) =>
  p.adopt.map((a) => [a.externalId, a.transactionId, a.match]);

describe('planAdoption', () => {
  it('casa por conta + data + valor e insere o resto', () => {
    const p = planAdoption(
      [inc('p1', '2026-02-10', -1250), inc('p2', '2026-02-11', -990), inc('p3', '2026-02-12', 500)],
      [ex('t1', '2026-02-10', -1250), ex('t2', '2026-02-11', -991)],
    );
    expect(pairs(p)).toEqual([['p1', 't1', 'exact']]);
    expect(p.insert).toEqual(['p2', 'p3']); // sem chave, nada de aproximado
    expect(p.known).toEqual([]);
  });

  it('valores repetidos no mesmo dia: ordinal (na ordem de chegada)', () => {
    const p = planAdoption(
      [
        inc('p1', '2026-02-10', -1000),
        inc('p2', '2026-02-10', -1000),
        inc('p3', '2026-02-10', -1000),
      ],
      [ex('t1', '2026-02-10', -1000), ex('t2', '2026-02-10', -1000)],
    );
    expect(pairs(p)).toEqual([
      ['p1', 't1', 'exact'],
      ['p2', 't2', 'exact'],
    ]);
    expect(p.insert).toEqual(['p3']);
  });

  it('valores repetidos no mesmo dia: a mesma chave pareia primeiro', () => {
    const p = planAdoption(
      [
        inc('p1', '2026-02-10', -1000, { key: 'PIX:FULANO' }),
        inc('p2', '2026-02-10', -1000, { key: 'PIX:BELTRANA' }),
      ],
      [
        ex('t1', '2026-02-10', -1000, { key: 'PIX:BELTRANA' }),
        ex('t2', '2026-02-10', -1000, { key: 'PIX:FULANO' }),
      ],
    );
    expect(pairs(p)).toEqual([
      ['p1', 't2', 'exact'],
      ['p2', 't1', 'exact'],
    ]);
  });

  it('chave diferente no exato ainda adota (nome da empresa varia entre Pluggy e CSV)', () => {
    const p = planAdoption(
      [inc('p1', '2026-02-10', -5000, { key: 'PIX:EMPRESA EXEMPLO LTDA' })],
      [ex('t1', '2026-02-10', -5000, { key: 'PIX:EMPRESA EXEMPLO' })],
    );
    expect(pairs(p)).toEqual([['p1', 't1', 'exact']]);
  });

  it('só adota linha sem externalId; a já sincronizada vai para known', () => {
    const p = planAdoption(
      [inc('p1', '2026-02-10', -1000), inc('p2', '2026-02-10', -1000)],
      [
        ex('t1', '2026-02-10', -1000, { externalId: 'p1' }),
        ex('t2', '2026-02-10', -1000, { externalId: 'outro' }),
      ],
    );
    expect(p.known).toEqual([{ externalId: 'p1', transactionId: 't1' }]);
    expect(p.adopt).toEqual([]);
    expect(p.insert).toEqual(['p2']);
  });

  it('contas diferentes não casam (nem no known)', () => {
    const p = planAdoption(
      [inc('p1', '2026-02-10', -1000, { accountId: 'cartao' })],
      [
        ex('t1', '2026-02-10', -1000, { externalId: null }),
        ex('t2', '2026-02-10', -1, { externalId: 'p1' }),
      ],
    );
    expect(p.adopt).toEqual([]);
    expect(p.known).toEqual([]);
    expect(p.insert).toEqual(['p1']);
  });

  it('externalId repetido no lote: fica a 1ª ocorrência', () => {
    const p = planAdoption([inc('p1', '2026-02-10', -1), inc('p1', '2026-02-10', -1)], []);
    expect(p.insert).toEqual(['p1']);
  });

  it.each([
    ['+1 centavo, mesma chave', -15451, 'K', 'K', 'amount_near'],
    ['−1 centavo, mesma chave', -15449, 'K', 'K', 'amount_near'],
    ['+2 centavos', -15452, 'K', 'K', null],
    ['+1 centavo, chave diferente: só como par único', -15451, 'K', 'OUTRA', 'unique_near'],
    ['+1 centavo, sem chave', -15451, undefined, undefined, null],
  ])('valor aproximado: %s', (_l, amount, kIn, kEx, match) => {
    const p = planAdoption(
      [inc('p1', '2026-02-10', amount, kIn ? { key: kIn } : {})],
      [ex('t1', '2026-02-10', -15450, kEx ? { key: kEx } : {})],
    );
    expect(p.adopt[0]?.match ?? null).toBe(match);
    if (match) expect(p.adopt[0]?.amountDeltaCents).toBe(amount + 15450);
  });

  it('aproximado escolhe o valor mais próximo', () => {
    const p = planAdoption(
      [inc('p1', '2026-02-10', -1001, { key: 'K' })],
      [ex('t1', '2026-02-10', -1003, { key: 'K' }), ex('t2', '2026-02-10', -1000, { key: 'K' })],
      { amountToleranceCents: 2 },
    );
    expect(pairs(p)).toEqual([['p1', 't2', 'amount_near']]);
  });

  it.each([
    ['redatada 7 dias', '2026-03-08', 'installment'],
    ['redatada 45 dias', '2026-04-15', 'installment'],
    ['46 dias: não', '2026-04-16', null],
  ])('parcela: %s', (_l, existingDate, match) => {
    const p = planAdoption(
      [inc('p1', '2026-03-01', -8512, { key: 'PIX:FULANO', installment: { number: 1, count: 2 } })],
      [
        ex('t1', existingDate, -8511, { key: 'PIX:FULANO', installment: { number: 1, count: 2 } }),
        ex('t2', '2026-03-01', -8511, { key: 'PIX:FULANO', installment: { number: 2, count: 2 } }),
      ],
    );
    expect(p.adopt[0]?.match ?? null).toBe(match);
    if (match) expect(p.adopt[0]?.transactionId).toBe('t1');
  });

  it.each([
    ['dia 30 lançado no dia 1', '2026-05-01', '2026-04-30', 'date_near'],
    ['virada de ano', '2027-01-01', '2026-12-31', 'date_near'],
    ['fevereiro', '2026-03-01', '2026-02-28', 'date_near'],
    ['2 dias: só como par único', '2026-05-02', '2026-04-30', 'unique_near'],
  ])('data ±1: %s', (_l, dIn, dEx, match) => {
    const p = planAdoption(
      [inc('p1', dIn, -4200, { key: 'LOJA X' })],
      [ex('t1', dEx, -4200, { key: 'LOJA X' })],
    );
    expect(p.adopt[0]?.match ?? null).toBe(match);
  });

  it('sinal oposto nunca casa (valor zero com tolerância)', () => {
    const p = planAdoption(
      [inc('p1', '2026-02-10', 1, { key: 'K' })],
      [ex('t1', '2026-02-10', -1, { key: 'K' })],
      { amountToleranceCents: 5 },
    );
    expect(p.adopt).toEqual([]);
  });

  it('exato tem prioridade sobre o aproximado', () => {
    const p = planAdoption(
      [inc('p1', '2026-02-10', -1001, { key: 'K' }), inc('p2', '2026-02-10', -1000, { key: 'K' })],
      [ex('t1', '2026-02-10', -1000, { key: 'K' })],
    );
    expect(pairs(p)).toEqual([['p2', 't1', 'exact']]);
    expect(p.insert).toEqual(['p1']);
  });

  it('opções inválidas', () => {
    expect(() => planAdoption([], [], { amountToleranceCents: -1 })).toThrow(RangeError);
    expect(() => planAdoption([], [], { dateToleranceDays: 0.5 })).toThrow(RangeError);
  });

  it('determinística: mesma entrada, mesmo plano', () => {
    const a = [
      inc('p1', '2026-02-10', -1001, { key: 'K' }),
      inc('p2', '2026-02-10', -999, { key: 'K' }),
    ];
    const e = [
      ex('t1', '2026-02-10', -1000, { key: 'K' }),
      ex('t2', '2026-02-10', -1000, { key: 'K' }),
    ];
    expect(planAdoption(a, e)).toEqual(planAdoption(a, e));
    expect(pairs(planAdoption(a, e))).toEqual([
      ['p1', 't1', 'amount_near'],
      ['p2', 't2', 'amount_near'],
    ]);
  });
  describe('passe 5: par único (chave livre)', () => {
    const k = (number: number, count: number) => ({ installment: { number, count } });

    it('parcela com a mesma k/N e chave diferente, a 7 dias e 1 centavo: adota', () => {
      const p = planAdoption(
        [inc('p1', '2026-03-10', -10001, { key: 'PIX FULANO', ...k(2, 6) })],
        [ex('t1', '2026-03-03', -10000, { key: 'FULANO', ...k(2, 6) })],
      );
      expect(pairs(p)).toEqual([['p1', 't1', 'unique_near']]);
      expect(p.adopt[0]).toMatchObject({ amountDeltaCents: -1, dateDeltaDays: 7 });
    });

    it('mesma chave, sem parcela, 7 dias depois: adota', () => {
      const p = planAdoption(
        [inc('p1', '2026-03-01', -5001, { key: 'K' })],
        [ex('t1', '2026-03-08', -5000, { key: 'K' })],
      );
      expect(pairs(p)).toEqual([['p1', 't1', 'unique_near']]);
    });

    it('dois candidatos (de qualquer lado): não adota', () => {
      const twoExisting = planAdoption(
        [inc('p1', '2026-03-10', -5000, { key: 'A' })],
        [ex('t1', '2026-03-05', -5000, { key: 'B' }), ex('t2', '2026-03-14', -5001, { key: 'C' })],
      );
      expect(twoExisting.adopt).toEqual([]);
      const twoIncoming = planAdoption(
        [
          inc('p1', '2026-03-05', -5000, { key: 'A' }),
          inc('p2', '2026-03-14', -5000, { key: 'C' }),
        ],
        [ex('t1', '2026-03-10', -5001, { key: 'B' })],
      );
      expect(twoIncoming.adopt).toEqual([]);
    });

    it('fora da janela, sinal oposto, parcela × não parcela, k/N diferente ou sem chave: não adota', () => {
      const none = (incoming: AdoptionIncoming[], existing: AdoptionExisting[]) =>
        expect(planAdoption(incoming, existing).adopt).toEqual([]);
      none(
        [inc('p1', '2026-03-12', -5000, { key: 'A' })],
        [ex('t1', '2026-03-01', -5000, { key: 'B' })],
      );
      none(
        [inc('p1', '2026-03-02', 5000, { key: 'A' })],
        [ex('t1', '2026-03-01', -5000, { key: 'B' })],
      );
      none(
        [inc('p1', '2026-03-02', -5000, { key: 'A', ...k(1, 3) })],
        [ex('t1', '2026-03-01', -5000, { key: 'B' })],
      );
      none(
        [inc('p1', '2026-03-02', -5000, { key: 'A', ...k(1, 3) })],
        [ex('t1', '2026-03-01', -5000, { key: 'B', ...k(2, 3) })],
      );
      none([inc('p1', '2026-03-02', -5000)], [ex('t1', '2026-03-01', -5001, { key: 'B' })]);
      none(
        [inc('p1', '2026-03-02', -5000, { key: 'A' })],
        [ex('t1', '2026-03-01', -5002, { key: 'B' })],
      );
    });

    it('janela configurável', () => {
      const p = planAdoption(
        [inc('p1', '2026-03-05', -5000, { key: 'A' })],
        [ex('t1', '2026-03-01', -5000, { key: 'B' })],
        { uniqueWindowDays: 3 },
      );
      expect(p.adopt).toEqual([]);
      expect(() => planAdoption([], [], { uniqueWindowDays: -1 })).toThrow(RangeError);
    });
  });
});
