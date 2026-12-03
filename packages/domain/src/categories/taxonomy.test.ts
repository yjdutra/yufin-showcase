import { describe, expect, it } from 'vitest';
import type { SystemHint } from '../import/classify.ts';
import {
  CATEGORY_COLORS,
  CATEGORY_ICONS,
  CATEGORY_KINDS,
  CATEGORY_TAXONOMY,
  isLeafCategoryKey,
  SYSTEM_CATEGORY_KEYS,
  systemCategoryKeyForHint,
  taxonomyNode,
} from './taxonomy.ts';

const roots = CATEGORY_TAXONOMY.filter((c) => c.parentKey === null);
const children = CATEGORY_TAXONOMY.filter((c) => c.parentKey !== null);

describe('CATEGORY_TAXONOMY (seed)', () => {
  it('chaves únicas e no formato grupo[.filha]', () => {
    const keys = CATEGORY_TAXONOMY.map((c) => c.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const c of CATEGORY_TAXONOMY) {
      expect(c.key).toMatch(/^[a-z0-9_]+(\.[a-z0-9_]+)?$/);
      if (c.parentKey) expect(c.key.startsWith(`${c.parentKey}.`)).toBe(true);
    }
  });

  it('no máximo 2 níveis: o pai de toda filha é um grupo de 1º nível', () => {
    for (const c of children) {
      expect(taxonomyNode(c.parentKey as string)?.parentKey).toBeNull();
    }
  });

  it('grupos vêm antes das filhas, e a ordem é sequencial em cada nível', () => {
    const seen = new Set<string>();
    for (const c of CATEGORY_TAXONOMY) {
      if (c.parentKey) expect(seen.has(c.parentKey)).toBe(true);
      seen.add(c.key);
    }
    expect(roots.map((r) => r.sortOrder)).toEqual(roots.map((_, i) => i));
    for (const r of roots) {
      const kids = children.filter((c) => c.parentKey === r.key);
      expect(kids.map((k) => k.sortOrder)).toEqual(kids.map((_, i) => i));
    }
  });

  it('nomes únicos entre irmãs', () => {
    for (const parent of [null, ...roots.map((r) => r.key)]) {
      const names = CATEGORY_TAXONOMY.filter((c) => c.parentKey === parent).map((c) => c.name);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it('kind, color e icon vêm das listas fechadas; filhas herdam kind e cor do grupo', () => {
    for (const c of CATEGORY_TAXONOMY) {
      expect(CATEGORY_KINDS).toContain(c.kind);
      expect(CATEGORY_COLORS).toContain(c.color);
      expect(CATEGORY_ICONS).toContain(c.icon);
      if (c.parentKey) {
        const p = taxonomyNode(c.parentKey);
        expect(c.kind).toBe(p?.kind);
        expect(c.color).toBe(p?.color);
      }
    }
  });

  it('paleta: receita = cat-6; encargos = interest; Outros e sistema = cat-neutral', () => {
    for (const r of roots) {
      if (r.kind === 'income') expect(r.color).toBe('cat-6');
      else if (r.kind === 'fee') expect(r.color).toBe('interest');
      else if (r.systemKey || r.key === 'outros') expect(r.color).toBe('cat-neutral');
      else expect(['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5']).toContain(r.color);
    }
  });

  it('systemKey só nas de sistema, igual à key', () => {
    const systemRoots = new Set(roots.filter((r) => r.systemKey).map((r) => r.key));
    expect([...systemRoots].sort()).toEqual(
      ['a_classificar', 'encargos', 'estornos', 'movimento_divida', 'transferencia'].sort(),
    );
    for (const c of CATEGORY_TAXONOMY) {
      const root = c.parentKey ?? c.key;
      expect(c.systemKey).toBe(systemRoots.has(root) ? c.key : null);
    }
  });

  it.each([
    ['receitas.salario', 'income', 'Salário'],
    ['receitas.cashback', 'income', 'Cashback'],
    ['dividas.pagamento', 'expense', 'Pagamento de dívida ou empréstimo'],
    ['alimentacao.marmita', 'expense', 'Marmita e refeição do dia a dia'],
    ['moradia.aluguel', 'expense', 'Aluguel'],
    ['transferencia.pagamento_fatura', 'transfer', 'Pagamento de fatura'],
    ['transferencia.pix_credito', 'transfer', 'Pix no crédito'],
    ['movimento_divida.parcelamento_fatura', 'debt', 'Parcelamento de fatura'],
    ['encargos.iof_internacional', 'fee', 'IOF de compra internacional'],
    ['encargos.juros_pix_credito', 'fee', 'Juros do Pix no crédito'],
    ['estornos', 'expense', 'Estornos'],
  ])('%s existe (%s, "%s")', (key, kind, name) => {
    const n = taxonomyNode(key);
    expect(n?.kind).toBe(kind);
    expect(n?.name).toBe(name);
    expect(isLeafCategoryKey(key)).toBe(true);
  });

  it.each([
    ['moradia', false],
    ['receitas', false],
    ['moradia.aluguel', true],
    ['estornos', true],
    ['a_classificar', true],
    ['nao.existe', false],
    ['', false],
  ])('isLeafCategoryKey(%j) = %s', (key, leaf) => {
    expect(isLeafCategoryKey(key)).toBe(leaf);
  });

  it.each([
    ['moradia.aluguel', true],
    ['moradia.energia', true],
    ['alimentacao.mercado', true],
    ['saude.farmacia', true],
    ['alimentacao.restaurantes', false],
    ['lazer.eventos', false],
    ['transferencia.pix_credito', false],
  ])('essencial: %s → %s', (key, essential) => {
    expect(taxonomyNode(key)?.isEssential).toBe(essential);
  });

  it('SYSTEM_CATEGORY_KEYS apontam para nós de sistema', () => {
    for (const key of Object.values(SYSTEM_CATEGORY_KEYS)) {
      expect(taxonomyNode(key)?.systemKey).toBe(key);
    }
  });

  it.each<[SystemHint, string]>([
    ['pagamento_fatura', 'transferencia.pagamento_fatura'],
    ['pix_credito', 'transferencia.pix_credito'],
    ['limite_convertido', 'transferencia.limite_convertido'],
    ['reserva', 'transferencia.reserva'],
    ['parcelamento_fatura', 'movimento_divida.parcelamento_fatura'],
    ['iof_internacional', 'encargos.iof_internacional'],
    ['estorno', 'estornos'],
  ])('dica %s → categoria folha %s', (hint, key) => {
    expect(systemCategoryKeyForHint(hint)).toBe(key);
    expect(isLeafCategoryKey(key)).toBe(true);
  });
});
