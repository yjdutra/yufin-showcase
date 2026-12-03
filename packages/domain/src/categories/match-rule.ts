import { foldText, normalizeDescription } from '../import/normalize.ts';
import type { StatementEntity } from '../import/types.ts';

/**
 * Regras de categoria (tabela `category_rules`): casam sobre a **chave normalizada** da descrição
 * (`normalizeDescription(descricao).key`, a mesma da idempotência e dos grupos), nunca sobre o
 * texto bruto.
 *
 * - `equals`: chave inteira igual ao padrão (é o que "lembrar para os parecidos" cria a partir de
 *   um grupo: padrão = `suggestGroupKey`).
 * - `prefix`: a chave começa com o padrão **em fronteira de palavra** ("ZOOM" casa "ZOOM TRIP",
 *   não "ZOOMRIDES"; para isso use `contains`).
 * - `contains`: o padrão aparece em qualquer lugar da chave (substring simples).
 * - Filtros opcionais: tipo de conta (`checking` | `credit_card`) e sinal do valor
 *   (`negative` = saída, `positive` = entrada; valor zero não casa nenhum dos dois).
 * - Ordem: `priority` **crescente** (1 vem antes de 10); empate → `equals` antes de `prefix` antes
 *   de `contains`; depois o padrão mais longo; depois `id`. A **primeira** que casa vence.
 * - Regra desligada (`enabled: false`) ou com padrão vazio nunca casa.
 *
 * Categoria escolhida à mão (`category_source = manual`) nunca é sobrescrita por regra: isso é
 * decisão do chamador (o serviço só aplica regra em lançamento sem categoria ou com `rule`).
 */

export type RuleMatchType = 'equals' | 'prefix' | 'contains';
export type RuleSign = 'negative' | 'positive';

export interface CategoryRule {
  readonly id: string;
  readonly pattern: string;
  readonly matchType: RuleMatchType;
  readonly categoryId: string;
  readonly priority: number;
  readonly accountKind?: StatementEntity | null;
  readonly sign?: RuleSign | null;
  readonly enabled?: boolean;
}

export interface RuleTarget {
  /** Descrição bruta (com sufixo de parcela) ou a chave já normalizada. */
  readonly description: string;
  readonly accountKind: StatementEntity;
  readonly amountCents: number;
}

/**
 * Normaliza o padrão de uma regra para o alfabeto da chave (`[A-Z0-9 ]`): sem acento, maiúsculas,
 * pontuação vira espaço, espaços colapsados. Não aplica as limpezas de `normalizeDescription`
 * (um padrão "PIX NO CREDITO" continua igual).
 */
export function normalizeRulePattern(pattern: string): string {
  return foldText(pattern)
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
}

/**
 * Chave de agrupamento de lançamentos parecidos (`list_transaction_groups`). É a chave
 * normalizada, então serve direto como padrão `equals` de uma regra.
 */
export function suggestGroupKey(description: string): string {
  return normalizeDescription(description).key;
}

const TYPE_RANK: Readonly<Record<RuleMatchType, number>> = { equals: 0, prefix: 1, contains: 2 };

function compareRules(a: CategoryRule, b: CategoryRule): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  const t = TYPE_RANK[a.matchType] - TYPE_RANK[b.matchType];
  if (t !== 0) return t;
  const la = normalizeRulePattern(a.pattern).length;
  const lb = normalizeRulePattern(b.pattern).length;
  if (la !== lb) return lb - la;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Ordena as regras na ordem de avaliação (cópia; não altera a entrada). */
export function sortRules<R extends CategoryRule>(rules: readonly R[]): R[] {
  return [...rules].sort(compareRules);
}

/** Verdadeiro se a regra casa com a chave e os filtros (sem olhar a ordem). */
export function ruleMatchesKey(
  rule: CategoryRule,
  key: string,
  target: Pick<RuleTarget, 'accountKind' | 'amountCents'>,
): boolean {
  if (rule.enabled === false) return false;
  const p = normalizeRulePattern(rule.pattern);
  if (p === '') return false;
  if (rule.accountKind && rule.accountKind !== target.accountKind) return false;
  if (rule.sign === 'negative' && !(target.amountCents < 0)) return false;
  if (rule.sign === 'positive' && !(target.amountCents > 0)) return false;
  switch (rule.matchType) {
    case 'equals':
      return key === p;
    case 'prefix':
      return key === p || key.startsWith(`${p} `);
    case 'contains':
      return key.includes(p);
    default:
      return false;
  }
}

/**
 * Primeira regra que casa (na ordem de `sortRules`), ou `null`. A descrição é normalizada aqui.
 */
export function matchRule<R extends CategoryRule>(
  rules: readonly R[],
  target: RuleTarget,
): R | null {
  const key = normalizeDescription(target.description).key;
  for (const rule of sortRules(rules)) {
    if (ruleMatchesKey(rule, key, target)) return rule;
  }
  return null;
}
