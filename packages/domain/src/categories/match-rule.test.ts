import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type CategoryRule,
  matchRule,
  normalizeRulePattern,
  type RuleTarget,
  ruleMatchesKey,
  sortRules,
  suggestGroupKey,
} from './match-rule.ts';

const rule = (id: string, pattern: string, extra: Partial<CategoryRule> = {}): CategoryRule => ({
  id,
  pattern,
  matchType: 'equals',
  categoryId: `cat-${id}`,
  priority: 100,
  ...extra,
});

const card = (description: string, amountCents = -1000): RuleTarget => ({
  description,
  accountKind: 'credit_card',
  amountCents,
});

describe('normalizeRulePattern', () => {
  it.each([
    ['uber', 'UBER'],
    ['  Padaria   São João ', 'PADARIA SAO JOAO'],
    ['Ifd*Lanche', 'IFD LANCHE'],
    ['PIX NO CREDITO', 'PIX NO CREDITO'],
    ['', ''],
    ['***', ''],
  ])('%j → %j', (input, out) => {
    expect(normalizeRulePattern(input)).toBe(out);
  });
});

describe('ruleMatchesKey', () => {
  it.each<[string, CategoryRule['matchType'], string, boolean]>([
    ['equals igual', 'equals', 'PADARIA EXEMPLO', true],
    ['equals com caixa/acento diferentes', 'equals', 'padaria éxemplo', true],
    ['equals parcial não casa', 'equals', 'PADARIA', false],
    ['prefix em fronteira de palavra', 'prefix', 'PADARIA', true],
    ['prefix igual à chave inteira', 'prefix', 'PADARIA EXEMPLO', true],
    ['prefix no meio da palavra não casa', 'prefix', 'PADAR', false],
    ['contains no meio', 'contains', 'RIA EX', true],
    ['contains ausente', 'contains', 'MERCADO', false],
  ])('%s', (_l, matchType, pattern, ok) => {
    const r = rule('1', pattern, { matchType });
    expect(
      ruleMatchesKey(r, 'PADARIA EXEMPLO', { accountKind: 'credit_card', amountCents: -1 }),
    ).toBe(ok);
  });

  it.each<[string, Partial<CategoryRule>, RuleTarget['accountKind'], number, boolean]>([
    ['sem filtros, valor zero', {}, 'checking', 0, true],
    ['conta certa', { accountKind: 'checking' }, 'checking', -1, true],
    ['conta errada', { accountKind: 'checking' }, 'credit_card', -1, false],
    ['saída casa negative', { sign: 'negative' }, 'checking', -1, true],
    ['entrada não casa negative', { sign: 'negative' }, 'checking', 1, false],
    ['zero não casa negative', { sign: 'negative' }, 'checking', 0, false],
    ['zero não casa positive', { sign: 'positive' }, 'checking', 0, false],
    ['estorno casa positive', { sign: 'positive' }, 'credit_card', 500, true],
    ['regra desligada', { enabled: false }, 'checking', -1, false],
    ['filtros nulos = sem filtro', { accountKind: null, sign: null }, 'checking', 1, true],
  ])('filtros: %s', (_l, extra, accountKind, amountCents, ok) => {
    const r = rule('1', 'X', extra);
    expect(ruleMatchesKey(r, 'X', { accountKind, amountCents })).toBe(ok);
  });

  it('padrão vazio (ou só pontuação) nunca casa', () => {
    for (const matchType of ['equals', 'prefix', 'contains'] as const) {
      expect(
        ruleMatchesKey(rule('1', ' * ', { matchType }), 'QUALQUER', {
          accountKind: 'checking',
          amountCents: -1,
        }),
      ).toBe(false);
    }
  });
});

describe('matchRule', () => {
  it('normaliza a descrição: gateway, acento e parcela não atrapalham', () => {
    const rules = [rule('a', 'LOJA EXEMPLO')];
    expect(matchRule(rules, card('Mp *Loja Exemplo - Parcela 3/10'))?.id).toBe('a');
    expect(matchRule(rules, card('LOJA ÉXEMPLO'))?.id).toBe('a');
  });

  it('Pix da conta casa por prefixo do favorecido', () => {
    const rules = [
      rule('p', 'PIX FULANO DE TAL', { matchType: 'prefix', accountKind: 'checking' }),
    ];
    const t: RuleTarget = {
      description:
        'Transferência enviada pelo Pix - FULANO DE TAL - •••.123.456-•• - BANCO EXEMPLO S.A. (0001) Agência: 1 Conta: 1-0',
      accountKind: 'checking',
      amountCents: -7500,
    };
    expect(matchRule(rules, t)?.id).toBe('p');
    expect(matchRule(rules, { ...t, accountKind: 'credit_card' })).toBeNull();
  });

  it.each<[string, CategoryRule[], string | null]>([
    ['nenhuma casa', [rule('a', 'OUTRA')], null],
    ['lista vazia', [], null],
    [
      'prioridade menor vence',
      [rule('a', 'UBER TRIP', { priority: 20 }), rule('b', 'UBER TRIP', { priority: 10 })],
      'b',
    ],
    [
      'empate de prioridade: equals antes de prefix antes de contains',
      [
        rule('c', 'UBER', { matchType: 'contains' }),
        rule('p', 'UBER', { matchType: 'prefix' }),
        rule('e', 'UBER TRIP', { matchType: 'equals' }),
      ],
      'e',
    ],
    [
      'empate de tipo: padrão mais longo vence',
      [
        rule('curto', 'UBER', { matchType: 'prefix' }),
        rule('longo', 'UBER TRIP', { matchType: 'prefix' }),
      ],
      'longo',
    ],
    [
      'empate total: menor id',
      [rule('b', 'UBER', { matchType: 'prefix' }), rule('a', 'UBER', { matchType: 'prefix' })],
      'a',
    ],
    [
      'a desligada é pulada',
      [
        rule('a', 'UBER TRIP', { priority: 1, enabled: false }),
        rule('b', 'UBER', { matchType: 'prefix' }),
      ],
      'b',
    ],
  ])('%s', (_l, rules, expected) => {
    expect(matchRule(rules, card('Uber Trip'))?.id ?? null).toBe(expected);
  });

  const arbRule = fc.record({
    id: fc.string({ minLength: 1, maxLength: 4 }),
    pattern: fc.constantFrom('UBER', 'UBER TRIP', 'TRIP', 'PADARIA', 'A', ''),
    matchType: fc.constantFrom('equals', 'prefix', 'contains') as fc.Arbitrary<
      CategoryRule['matchType']
    >,
    categoryId: fc.constant('x'),
    priority: fc.integer({ min: 0, max: 3 }),
    sign: fc.constantFrom(undefined, 'negative', 'positive') as fc.Arbitrary<CategoryRule['sign']>,
  });
  const arbTarget = fc.record({
    description: fc.constantFrom('Uber Trip', 'Uber', 'Padaria da Esquina', 'Trip Uber'),
    accountKind: fc.constantFrom('checking', 'credit_card') as fc.Arbitrary<
      RuleTarget['accountKind']
    >,
    amountCents: fc.integer({ min: -1000, max: 1000 }),
  });

  it('propriedade: é a primeira de sortRules que casa, e não depende da ordem da entrada', () => {
    fc.assert(
      fc.property(fc.array(arbRule, { maxLength: 8 }), arbTarget, (rules, t) => {
        const key = suggestGroupKey(t.description);
        const expected = sortRules(rules).find((r) => ruleMatchesKey(r, key, t)) ?? null;
        expect(matchRule(rules, t)).toBe(expected);
        const reversed = matchRule([...rules].reverse(), t);
        expect(reversed?.id ?? null).toBe(expected?.id ?? null);
        expect(reversed?.priority ?? null).toBe(expected?.priority ?? null);
      }),
    );
  });
});

describe('suggestGroupKey', () => {
  it.each([
    ['Mp *Loja Exemplo', 'LOJA EXEMPLO'],
    ['Loja Exemplo - Parcela 2/5', 'LOJA EXEMPLO'],
    ['Ifd*Lanche Bom', 'IFOOD LANCHE BOM'],
    ['', 'SEM DESCRICAO'],
  ])('%j → %j', (d, key) => {
    expect(suggestGroupKey(d)).toBe(key);
  });

  it('propriedade: a regra equals criada a partir do grupo casa com toda descrição do grupo', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (d) => {
        const key = suggestGroupKey(d);
        expect(suggestGroupKey(key)).toBe(key);
        expect(matchRule([rule('g', key)], card(d))?.id).toBe('g');
      }),
    );
  });
});
