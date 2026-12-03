import { parseCivilDate, toParts } from '../civil-date.ts';
import { formatBrlComma } from '../import/parse-brl.ts';
import { cents } from '../money.ts';
import {
  type MonthlySummary,
  monthOf,
  parseMonth,
  type SummaryCategory,
} from '../reports/monthly-summary.ts';
import { compareMonths, daysInMonthOf, monthsBetween } from './months.ts';

/**
 * Metas mensais (tetos de gasto) por categoria e por entidade (etapa 04, ADR 0016).
 *
 * - **Vigência:** uma linha vale de `monthFrom` a `monthTo` (inclusive; `null` = sem fim).
 *   "A partir de novembro" fecha a linha anterior em outubro e cria outra; "só em dezembro" cria
 *   `monthFrom = monthTo = dezembro`, que tem precedência por ser a mais específica.
 * - **Gasto do alvo** (`budgetSpentCents`): vem de `monthlySummary` (só `regular`, estorno abate,
 *   sem transferência, caixinha nem movimento de dívida; mês pela data do lançamento). Teto de
 *   categoria pai soma as filhas; teto de entidade conta só os lançamentos da entidade, sem
 *   encargos. Os dois tetos são independentes: um gasto pode contar nos dois.
 * - **Status e ritmo** (`budgetStatus`): ver a função.
 * - **Quanto ainda posso gastar** (etapa 06): `budgetSpentBreakdown` separa parcelas antigas
 *   (k/N com k ≥ 2) de compras novas; `budgetStatus` dá `perDayCents` e `daysLeft`;
 *   `freeWithinBudgetsCents` soma o livre nos tetos de categoria; `uncappedSpending` lista o gasto
 *   em categorias sem teto.
 */

export type BudgetTarget =
  | { readonly type: 'category'; readonly categoryId: string }
  | { readonly type: 'merchant'; readonly merchantId: string };

export interface BudgetLimit {
  readonly id: string;
  readonly target: BudgetTarget;
  readonly amountCents: number;
  /** `AAAA-MM`, inclusive. */
  readonly monthFrom: string;
  /** `AAAA-MM`, inclusive; `null` = sem fim. */
  readonly monthTo: string | null;
}

/** Chave estável do alvo (`category:<id>` ou `merchant:<id>`). */
export function budgetTargetKey(target: BudgetTarget): string {
  return target.type === 'category'
    ? `category:${target.categoryId}`
    : `merchant:${target.merchantId}`;
}

function assertLimit(l: BudgetLimit): void {
  parseMonth(l.monthFrom);
  if (l.monthTo !== null) {
    parseMonth(l.monthTo);
    if (compareMonths(l.monthTo, l.monthFrom) < 0) {
      throw new RangeError(`teto ${l.id}: monthTo (${l.monthTo}) antes de monthFrom`);
    }
  }
  if (!Number.isSafeInteger(l.amountCents) || l.amountCents < 0) {
    throw new RangeError(`teto ${l.id}: valor inválido (${String(l.amountCents)})`);
  }
}

const covers = (l: BudgetLimit, month: string) =>
  compareMonths(l.monthFrom, month) <= 0 &&
  (l.monthTo === null || compareMonths(month, l.monthTo) <= 0);

/** Duração do intervalo em meses (aberto = infinito). */
const span = (l: BudgetLimit) =>
  l.monthTo === null ? Number.POSITIVE_INFINITY : monthsBetween(l.monthFrom, l.monthTo) + 1;

/** `true` se `a` tem precedência sobre `b` no mesmo mês. */
function wins(a: BudgetLimit, b: BudgetLimit): boolean {
  const sa = span(a);
  const sb = span(b);
  if (sa !== sb) return sa < sb;
  const f = compareMonths(a.monthFrom, b.monthFrom);
  if (f !== 0) return f > 0;
  return a.id < b.id;
}

/**
 * Tetos em vigor no mês `month`: no máximo um por alvo.
 *
 * Vale a linha com `monthFrom ≤ M ≤ monthTo` (ou `monthTo` aberto). Com mais de uma candidata:
 * 1. a mais específica (intervalo fechado mais curto; aberto perde para qualquer fechado);
 * 2. empatando, a de `monthFrom` mais recente;
 * 3. empatando de novo (dado duplicado), o menor `id`, só para ser determinístico.
 *
 * A saída segue a ordem da primeira aparição de cada alvo na entrada. Lança `RangeError` para mês
 * inválido, `monthTo < monthFrom` ou valor negativo/não inteiro.
 */
export function resolveBudgets(limits: readonly BudgetLimit[], month: string): BudgetLimit[] {
  parseMonth(month);
  const order: string[] = [];
  const best = new Map<string, BudgetLimit>();
  for (const l of limits) {
    assertLimit(l);
    const key = budgetTargetKey(l.target);
    if (!order.includes(key)) order.push(key);
    if (!covers(l, month)) continue;
    const cur = best.get(key);
    if (!cur || wins(l, cur)) best.set(key, l);
  }
  return order.flatMap((k) => {
    const l = best.get(k);
    return l ? [l] : [];
  });
}

/**
 * Gasto do mês no alvo, a partir do `monthlySummary` do mesmo mês: categoria pai = total do grupo
 * (soma das filhas e do lançamento direto no pai); categoria filha = a filha; entidade = a linha de
 * `expensesByMerchant`. Sem movimento no mês = 0. Pode ser negativo (estorno maior que as compras).
 */
export function budgetSpentCents(
  summary: Pick<MonthlySummary, 'expensesByCategory' | 'expensesByMerchant'>,
  target: BudgetTarget,
): number {
  return findSpentLine(summary, target)?.cents ?? 0;
}

/** Gasto do alvo separado em parcelas antigas e compras novas (etapa 06). */
export interface BudgetSpentBreakdown {
  /** Igual a `budgetSpentCents`. */
  readonly spentCents: number;
  /** Parte vinda de parcelas k/N com k ≥ 2 (compras de meses anteriores). */
  readonly committedCents: number;
  /** spentCents − committedCents (1ª parcela e compra à vista). Pode ser negativo com estorno. */
  readonly newSpentCents: number;
}

/**
 * Como `budgetSpentCents`, mas separando as parcelas antigas (k/N com k ≥ 2; ver `monthlySummary`)
 * das compras novas. Categoria pai = grupo (soma das filhas e do direto); filha = a filha; entidade
 * = a linha de `expensesByMerchant`. Sem movimento: tudo 0.
 */
export function budgetSpentBreakdown(
  summary: Pick<MonthlySummary, 'expensesByCategory' | 'expensesByMerchant'>,
  target: BudgetTarget,
): BudgetSpentBreakdown {
  const line = findSpentLine(summary, target);
  const spentCents = line?.cents ?? 0;
  const committedCents = line?.committedCents ?? 0;
  return { spentCents, committedCents, newSpentCents: spentCents - committedCents };
}

function findSpentLine(
  summary: Pick<MonthlySummary, 'expensesByCategory' | 'expensesByMerchant'>,
  target: BudgetTarget,
): { readonly cents: number; readonly committedCents: number } | undefined {
  if (target.type === 'merchant') {
    return summary.expensesByMerchant.find((m) => m.merchantId === target.merchantId);
  }
  const id = target.categoryId;
  const group = summary.expensesByCategory.find((g) => g.id === id);
  if (group) return group;
  for (const g of summary.expensesByCategory) {
    const child = g.children.find((c) => c.id === id);
    if (child) return child;
  }
  return undefined;
}

export type BudgetStatusKind = 'ok' | 'attention' | 'over' | 'achieved' | 'upcoming';

export interface BudgetThresholds {
  /** % do teto a partir do qual o mês corrente fica em atenção (padrão 80). */
  readonly attentionPercent: number;
  /** Dia do mês a partir do qual o ritmo pode alertar (padrão 5: dias 1–4 não alertam ritmo). */
  readonly paceFromDay: number;
  /** Folga do ritmo, em % do teto: só alerta se gasto − esperado ≥ isto (padrão 5). */
  readonly paceTolerancePercent: number;
}

export const DEFAULT_BUDGET_THRESHOLDS: BudgetThresholds = {
  attentionPercent: 80,
  paceFromDay: 5,
  paceTolerancePercent: 5,
};

export interface BudgetStatusInput {
  readonly limitCents: number;
  /** Gasto líquido do mês no alvo (estorno já abatido; pode ser ≤ 0). */
  readonly spentCents: number;
  /** `AAAA-MM`. */
  readonly month: string;
  /** Hoje, data civil `AAAA-MM-DD` em America/Sao_Paulo (nunca `Date.now()` implícito). */
  readonly today: string;
  readonly thresholds?: Partial<BudgetThresholds>;
}

export interface BudgetStatusResult {
  /** max(0, gasto) / teto. Teto zero: 1 se gastou algo, senão 0. Não é dinheiro (pode ser float). */
  readonly usedRatio: number;
  /**
   * Gasto esperado até hoje pelo ritmo linear: teto × dia ÷ diasNoMês, arredondado ao centavo
   * mais próximo (meio centavo para cima). Mês fechado = teto; mês futuro = 0.
   */
  readonly expectedCents: number;
  /** teto − gasto. Negativo = estourou nesse valor. */
  readonly remainingCents: number;
  readonly status: BudgetStatusKind;
  /** Dia considerado no ritmo (mês fechado = diasNoMês; futuro = 0). */
  readonly elapsedDays: number;
  readonly daysInMonth: number;
  /**
   * Dias que faltam, **contando hoje**: mês corrente = diasNoMês − dia + 1 (dia 1 → diasNoMês;
   * último dia → 1); mês fechado = 0; mês futuro = diasNoMês.
   */
  readonly daysLeft: number;
  /**
   * Quanto dá por dia até o fim do mês: ⌊disponível ÷ daysLeft⌋ (arredonda para baixo no centavo,
   * para nunca sugerir mais do que cabe). Só no mês corrente e com disponível > 0; senão `null`.
   */
  readonly perDayCents: number | null;
  /** Explicação em português, para o Claude repassar ao Yuri. */
  readonly reason: string;
}

const brl = (c: number) => `${c < 0 ? '-' : ''}R$ ${formatBrlComma(cents(Math.abs(c)))}`;

/** round(n / d) meio para cima, com n ≥ 0 e d > 0, em aritmética exata. */
function roundHalfUp(n: bigint, d: bigint): number {
  return Number((2n * n + d) / (2n * d));
}

function assertPercent(v: number, label: string): void {
  if (!Number.isFinite(v) || v < 0) throw new RangeError(`${label} inválido: ${String(v)}`);
}

/**
 * Status de um teto no mês.
 *
 * - **Mês futuro** (`month` depois do mês de `today`): `upcoming`.
 * - **Mês fechado** (antes do mês de `today`): `over` se gasto > teto; senão `achieved`
 *   (gastar exatamente o teto é meta atingida).
 * - **Mês corrente**, na ordem:
 *   1. `over` se gasto ≥ teto (≥ 100%; teto zero só estoura com gasto > 0);
 *   2. `attention` se gasto ≥ 80% do teto;
 *   3. `attention` pelo ritmo se gasto > esperado, **a partir do dia 5** e com diferença ≥ 5% do
 *      teto (evita alarme no começo do mês e por centavos);
 *   4. `ok`.
 *   O dia de hoje conta como decorrido: no dia 1 o esperado é teto/diasNoMês; no último dia, o teto.
 *
 * Comparações em inteiros (BigInt), sem float. Limiares configuráveis em `thresholds`.
 */
export function budgetStatus(input: BudgetStatusInput): BudgetStatusResult {
  const { limitCents: limit, spentCents: spent, month } = input;
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new RangeError(`teto inválido: ${String(limit)}`);
  }
  if (!Number.isSafeInteger(spent)) throw new RangeError(`gasto inválido: ${String(spent)}`);
  parseMonth(month);
  const today = parseCivilDate(input.today);
  const t = { ...DEFAULT_BUDGET_THRESHOLDS, ...input.thresholds };
  assertPercent(t.attentionPercent, 'attentionPercent');
  assertPercent(t.paceTolerancePercent, 'paceTolerancePercent');
  assertPercent(t.paceFromDay, 'paceFromDay');

  const dim = daysInMonthOf(month);
  const positive = Math.max(0, spent);
  const usedRatio = limit > 0 ? positive / limit : positive > 0 ? 1 : 0;
  const remainingCents = limit - spent;
  const pct = Math.round(usedRatio * 100);
  const used = `Gastou ${brl(spent)} de ${brl(limit)} (${pct}%)`;
  const base = { usedRatio, remainingCents, daysInMonth: dim, perDayCents: null };

  const rel = compareMonths(month, monthOf(today));
  if (rel > 0) {
    return {
      ...base,
      expectedCents: 0,
      status: 'upcoming',
      elapsedDays: 0,
      daysLeft: dim,
      reason: `Mês ainda não começou. ${used}.`,
    };
  }
  if (rel < 0) {
    const over = spent > limit;
    return {
      ...base,
      expectedCents: limit,
      status: over ? 'over' : 'achieved',
      elapsedDays: dim,
      daysLeft: 0,
      reason: over
        ? `${used}: estourou ${brl(spent - limit)}.`
        : `${used}: meta atingida, sobraram ${brl(limit - spent)}.`,
    };
  }

  const day = toParts(today).day;
  const L = BigInt(limit);
  const S = BigInt(spent);
  const expectedCents = roundHalfUp(L * BigInt(day), BigInt(dim));
  const E = BigInt(expectedCents);
  const pace = `pelo ritmo, o esperado até o dia ${day}/${dim} é ${brl(expectedCents)}`;
  const daysLeft = dim - day + 1;
  const perDayCents = remainingCents > 0 ? Math.floor(remainingCents / daysLeft) : null;
  const common = { ...base, expectedCents, elapsedDays: day, daysLeft, perDayCents };
  const perDay =
    perDayCents === null
      ? ''
      : daysLeft === 1
        ? ` Hoje é o último dia: dá para gastar ${brl(perDayCents)}.`
        : ` Dá ${brl(perDayCents)} por dia nos ${daysLeft} dias que faltam (contando hoje).`;

  if (spent > 0 && spent >= limit) {
    return {
      ...common,
      status: 'over',
      reason:
        spent === limit ? `${used}: o teto acabou.` : `${used}: estourou ${brl(spent - limit)}.`,
    };
  }
  // percentuais como frações exatas: x% ⇔ x·10⁶ / 10⁸
  const scale = 1_000_000n;
  const attentionNum = BigInt(Math.round(t.attentionPercent * 1_000_000));
  if (spent > 0 && S * 100n * scale >= L * attentionNum) {
    return {
      ...common,
      status: 'attention',
      reason: `${used}: passou de ${t.attentionPercent}% do teto; ${pace}. Restam ${brl(remainingCents)}.${perDay}`,
    };
  }
  const tolNum = BigInt(Math.round(t.paceTolerancePercent * 1_000_000));
  if (day >= t.paceFromDay && S > E && (S - E) * 100n * scale >= L * tolNum) {
    return {
      ...common,
      status: 'attention',
      reason: `${used}: acima do ritmo; ${pace}. Restam ${brl(remainingCents)}.${perDay}`,
    };
  }
  return {
    ...common,
    status: 'ok',
    reason: `${used}; ${pace}. Restam ${brl(remainingCents)}.${perDay}`,
  };
}

// --- etapa 06: livre nos limites e gasto sem limite ---------------------------------------------

export interface FreeWithinBudgetsItem {
  readonly target: BudgetTarget;
  /** teto − gasto do mês (de `budgetStatus`); negativo = estourou. */
  readonly remainingCents: number;
}

/**
 * "Livre nos limites": soma dos disponíveis **positivos** dos tetos de **categoria** do mês.
 *
 * - Tetos de **entidade** não entram: a entidade já está dentro de uma categoria, e somar os dois
 *   contaria o mesmo dinheiro duas vezes.
 * - Teto na categoria pai **e** numa filha dela: conta só o do pai (o pai já cobre a filha). Se o pai
 *   estourou, a folga da filha também não entra (o dinheiro do grupo acabou).
 * - Disponível ≤ 0 (no teto ou estourado) não abate a soma: o total nunca é negativo.
 * - Alvo repetido: vale a primeira linha.
 *
 * `categories` traz o pai de cada categoria (só `id` e `parentId` são usados); categoria ausente é
 * tratada como sem pai.
 */
export function freeWithinBudgetsCents(
  items: readonly FreeWithinBudgetsItem[],
  categories: readonly Pick<SummaryCategory, 'id' | 'parentId'>[],
): number {
  const parentOf = new Map(categories.map((c) => [c.id, c.parentId]));
  const byCategory = new Map<string, number>();
  for (const it of items) {
    if (!Number.isSafeInteger(it.remainingCents)) {
      throw new RangeError(`disponível inválido: ${String(it.remainingCents)}`);
    }
    if (it.target.type !== 'category') continue;
    if (!byCategory.has(it.target.categoryId)) {
      byCategory.set(it.target.categoryId, it.remainingCents);
    }
  }
  let total = 0;
  for (const [id, remaining] of byCategory) {
    const parent = parentOf.get(id) ?? null;
    if (parent !== null && parent !== id && byCategory.has(parent)) continue;
    if (remaining > 0) total += remaining;
  }
  return total;
}

export interface UncappedSpendingItem {
  /** Filha (ou o pai, para lançamento direto nele) sem teto próprio nem do pai. */
  readonly categoryId: string;
  /** Gasto líquido do mês (> 0). */
  readonly cents: number;
  readonly count: number;
}

/**
 * "Sem limite": gasto do mês nas categorias de **despesa** que nenhum teto de categoria cobre.
 *
 * - Unidade: a filha de `expensesByCategory` (o lançamento direto num pai aparece como a "filha"
 *   com o id do próprio pai, inclusive quando o pai não tem filhas).
 * - Coberta = há teto de categoria na própria filha **ou** no pai dela. Tetos de entidade não
 *   cobrem categoria.
 * - Só grupos `kind = 'expense'`: encargos (`fee`) ficam fora (vão para a auditoria de juros), e
 *   transferência, Caixinha, pagamento de fatura e movimento de dívida já não entram no resumo.
 *   Saída sem categoria também fica fora (não é categoria; está em `summary.uncategorized`).
 * - Só gasto líquido > 0 (estorno maior que as compras não aparece).
 * - Ordem: valor decrescente; empate pelo id.
 *
 * `budgets` = tetos em vigor no mês (`resolveBudgets`); só o `target` é usado.
 */
export function uncappedSpending(
  summary: Pick<MonthlySummary, 'expensesByCategory'>,
  budgets: readonly Pick<BudgetLimit, 'target'>[],
): UncappedSpendingItem[] {
  const capped = new Set(
    budgets.flatMap((b) => (b.target.type === 'category' ? [b.target.categoryId] : [])),
  );
  const out: UncappedSpendingItem[] = [];
  for (const g of summary.expensesByCategory) {
    if (g.kind !== 'expense' || capped.has(g.id)) continue;
    for (const c of g.children) {
      if (capped.has(c.id) || c.cents <= 0) continue;
      out.push({ categoryId: c.id, cents: c.cents, count: c.count });
    }
  }
  return out.sort(
    (a, b) =>
      b.cents - a.cents || (a.categoryId < b.categoryId ? -1 : a.categoryId > b.categoryId ? 1 : 0),
  );
}
