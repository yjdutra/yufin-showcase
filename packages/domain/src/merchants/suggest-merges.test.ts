import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { suggestMerchantMerges } from './suggest-merges.ts';

const score = (a: string, b: string) =>
  suggestMerchantMerges([a, b], { minScore: 0 }).pairs[0]?.score ?? 0;

describe('suggestMerchantMerges: pares', () => {
  it.each([
    ['mês no fim (assinatura)', 'CLUBE EXEMPLO JUN', 'CLUBE EXEMPLO JUL', 1],
    ['espaço a mais', 'ZOOM RIDES', 'ZOOMRIDES', 1],
    ['sufixo societário', 'LOJAS EXEMPLAR', 'EXEMPLAR', 1],
    ['numeral romano e NuPay', 'AMAZON BR III NUPAY', 'AMAZON BR IV NUPAY', 1],
    ['sufixo .COM', 'STREAMFLIX COM', 'STREAMFLIX ENTRETENIMENTO', 0.9],
    ['nome truncado', 'STREAMROLL', 'STREAMRO', 0.9],
    ['prefixo de adquirente não reconhecido', 'XPTO BEBIDAS', 'VALE XPTOS BEBID', 0.82],
    ['marca colada × separada', 'ZOOMRIDES', 'ZOOM ZOOM TRIP HELP U', 0.72],
    ['Pix × compra da mesma empresa', 'PIX:EXEMPLOPAY', 'EXEMPLOPAY PAGAMENTOS S A', 0.9],
    ['começo igual, fim diferente', 'BAZARIUM', 'BAZARIODIAS', 0.6],
  ])('%s: %s × %s = %s', (_l, a, b, expected) => {
    expect(score(a, b)).toBe(expected);
  });

  it.each([
    ['vendedores diferentes da mesma plataforma', 'MERCADOLIVRE LOJA UM', 'MERCADOLIVRE OUTRA'],
    ['só palavra genérica em comum', 'BURGER REI', 'BAHIA BURGER E GRILL'],
    ['genérico × nome que começa com ele', 'EMPORIO CENTRAL DEZ', 'EMPORIOBAZAR'],
    ['pessoas com o mesmo sobrenome', 'PIX:FULANA GOMES DA SILVA', 'PIX:BELTRANA GOMES DA SILVA'],
    ['nada em comum', 'PADARIA EXEMPLO', 'POSTO MODELO'],
  ])('não sugere: %s', (_l, a, b) => {
    expect(score(a, b)).toBeLessThan(0.6);
  });

  it('explica o porquê', () => {
    const [p] = suggestMerchantMerges(['ZOOM RIDES', 'ZOOMRIDES']).pairs;
    expect(p?.reasons).toContain('mesmo nome sem espaços e sem sufixos');
  });
});

describe('suggestMerchantMerges: grupos', () => {
  it('junta as variações num grupo e ignora o resto', () => {
    const r = suggestMerchantMerges([
      'XPTO BEBIDAS',
      'VALE XPTOS BEBID',
      'VALE XPTO BEBIDA',
      'VALE LTDA XPTO',
      'PADARIA EXEMPLO',
      'CLUBE EXEMPLO JUN',
      'CLUBE EXEMPLO JUL',
    ]);
    expect(r.groups.map((g) => g.keys)).toEqual([
      ['VALE LTDA XPTO', 'VALE XPTO BEBIDA', 'VALE XPTOS BEBID', 'XPTO BEBIDAS'],
      ['CLUBE EXEMPLO JUL', 'CLUBE EXEMPLO JUN'],
    ]);
    expect(r.groups[1]?.minScore).toBe(1);
  });

  it.each([
    ['vazio', []],
    ['uma chave', ['A']],
    ['duplicada', ['PADARIA', 'PADARIA']],
  ])('sem sugestão: %s', (_l, keys) => {
    expect(suggestMerchantMerges(keys)).toEqual({ pairs: [], groups: [] });
  });

  it('limite de chaves', () => {
    expect(() => suggestMerchantMerges(['A', 'B', 'C'], { maxKeys: 2 })).toThrow(RangeError);
  });

  it('propriedade: nota em [0, 1], simétrica e independente da ordem da entrada', () => {
    const word = fc.constantFrom(
      'ZOOM',
      'ZOOMRIDES',
      'XPTO',
      'XPTOS',
      'BEBIDAS',
      'LTDA',
      'JUN',
      'CASA',
      'PIX:ANA',
    );
    const key = fc.array(word, { minLength: 1, maxLength: 4 }).map((ws) => ws.join(' '));
    fc.assert(
      fc.property(fc.array(key, { maxLength: 8 }), (keys) => {
        const r = suggestMerchantMerges(keys, { minScore: 0 });
        const r2 = suggestMerchantMerges([...keys].reverse(), { minScore: 0 });
        expect(r2).toEqual(r);
        for (const p of r.pairs) {
          expect(p.score).toBeGreaterThanOrEqual(0);
          expect(p.score).toBeLessThanOrEqual(1);
          expect(p.a < p.b).toBe(true);
        }
      }),
    );
  });
});
