import type { MerchantKind, StatementAccountKind, TransactionKind } from '@yufin/contracts';
import {
  classifyNubankLine,
  describeMerchant,
  matchRule,
  normalizeRulePattern,
  sortRules,
  systemCategoryKeyForHint,
} from '@yufin/domain';

/**
 * **Ponto de integração com o domínio** para entidades, regras e categoria efetiva
 * (`packages/domain/src/{merchants,categories}`, tarefa B1 do especialista-financeiro). Os serviços
 * da API dependem só desta porta; a chave da entidade, o tipo inferido, a dica de sistema e o
 * casamento de regra **não** são escritos aqui.
 *
 * A **precedência** da categoria efetiva (pedido do Yuri, 2026-10-01) fica em `resolveCategory`:
 * manual > sistema forte (IOF → encargos) > entidade > regra > sistema fraco (estorno sem compra,
 * transferências) > sem categoria. Lançamento que não é `regular` só recebe categoria de sistema.
 */

/** O que a importação/backfill precisa saber da entidade de uma linha. */
export interface MerchantDescriptor {
  /** Chave do alias (`PIX:<NOME>` ou chave normalizada). */
  key: string;
  /** Apelido inicial sugerido. */
  displayName: string;
  kind: MerchantKind;
  /** Linha de sistema: não cria entidade (só liga se a chave já existir). */
  systemLine: boolean;
}

/** Categoria de sistema da linha (pela dica do classificador). */
export interface SystemCategoryHint {
  /** `system_key` da categoria (ex.: `encargos.iof_internacional`). */
  systemKey: string;
  /** `strong` vence a entidade (encargos); `weak` só vale sem entidade/regra (estorno sem compra). */
  strength: 'strong' | 'weak';
}

export interface RuleView {
  id: string;
  categoryId: string;
  matchType: 'equals' | 'prefix' | 'contains';
  pattern: string;
  sign: 'negative' | 'positive' | null;
  accountKind: StatementAccountKind | null;
  priority: number;
}

export interface CategorizationTarget {
  kind: TransactionKind;
  /** Chave normalizada (`description_norm`). */
  descriptionNorm: string;
  accountKind: StatementAccountKind;
  amountCents: number;
  current: { categoryId: string | null; source: CategorySourceValue | null };
  system: { categoryId: string; strength: 'strong' | 'weak' } | null;
  merchantCategoryId: string | null;
}

export type CategorySourceValue = 'manual' | 'system' | 'merchant' | 'rule';

export interface ResolvedCategory {
  categoryId: string | null;
  source: CategorySourceValue | null;
  ruleId: string | null;
}

export interface CategoryDomain {
  describeMerchant(descriptionRaw: string, accountKind: StatementAccountKind): MerchantDescriptor;
  systemCategoryFor(
    descriptionRaw: string,
    accountKind: StatementAccountKind,
  ): SystemCategoryHint | null;
  normalizeRulePattern(pattern: string): string;
  /** Primeira regra que casa (ordem do domínio), ou `null`. */
  matchRule(rules: readonly RuleView[], target: CategorizationTarget): RuleView | null;
  /** Ordem de avaliação. */
  sortRules<R extends RuleView>(rules: readonly R[]): R[];
}

export const nubankCategoryDomain: CategoryDomain = {
  describeMerchant(descriptionRaw, accountKind) {
    const d = describeMerchant(descriptionRaw, accountKind);
    return {
      key: d.key,
      displayName: d.displayName,
      kind: d.kind,
      systemLine: d.systemLine,
    };
  },

  systemCategoryFor(descriptionRaw, accountKind) {
    const c = classifyNubankLine({ entity: accountKind, description: descriptionRaw });
    if (c.systemHint === undefined) return null;
    return {
      systemKey: systemCategoryKeyForHint(c.systemHint),
      // Estorno: o normal é abater a categoria da compra (mesma entidade); `estornos` é o fallback.
      strength: c.systemHint === 'estorno' ? 'weak' : 'strong',
    };
  },

  normalizeRulePattern: (pattern) => normalizeRulePattern(pattern),

  sortRules: (rules) => sortRules(rules),

  matchRule(rules, target) {
    return matchRule(rules, {
      description: target.descriptionNorm,
      accountKind: target.accountKind,
      amountCents: target.amountCents,
    });
  },
};

/** Porta usada pelos serviços. */
export const categoryDomain: CategoryDomain = nubankCategoryDomain;

/**
 * Categoria efetiva (precedência acima). Puro; quem chama decide o escopo (nunca é chamado para
 * mudar uma categoria manual: ela volta igual).
 */
export function resolveCategory(
  target: CategorizationTarget,
  rules: readonly RuleView[],
  domain: CategoryDomain,
): ResolvedCategory {
  const keep = (): ResolvedCategory => ({
    categoryId: target.current.categoryId,
    source: target.current.source,
    ruleId: null,
  });
  if (target.current.source === 'manual' && target.current.categoryId !== null) return keep();

  const system = target.system;
  if (target.kind !== 'regular') {
    return system
      ? { categoryId: system.categoryId, source: 'system', ruleId: null }
      : { categoryId: null, source: null, ruleId: null };
  }
  if (system?.strength === 'strong') {
    return { categoryId: system.categoryId, source: 'system', ruleId: null };
  }
  if (target.merchantCategoryId !== null) {
    return { categoryId: target.merchantCategoryId, source: 'merchant', ruleId: null };
  }
  const rule = domain.matchRule(rules, target);
  if (rule) return { categoryId: rule.categoryId, source: 'rule', ruleId: rule.id };
  if (system) return { categoryId: system.categoryId, source: 'system', ruleId: null };
  return { categoryId: null, source: null, ruleId: null };
}
