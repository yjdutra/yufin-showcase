import type { CategoryKind } from '../categories/taxonomy.ts';
import { SYSTEM_CATEGORY_KEYS } from '../categories/taxonomy.ts';
import { civilDate, parseCivilDate, toParts } from '../civil-date.ts';
import type { LedgerKind } from '../import/classify.ts';
import type { StatementEntity } from '../import/types.ts';
import { describeMerchant } from '../merchants/merchant.ts';
import { type Cents, cents } from '../money.ts';

/**
 * Resumo mensal (agregação pura; ADR 0012). Competência = data do lançamento (`date`, data civil).
 *
 * Fórmulas (todas em centavos, magnitudes positivas):
 * - Só entram lançamentos `kind = regular`. Transferências (pagamento de fatura, Pix no crédito e
 *   limite convertido no cartão, "Valor adicionado…" na conta, reserva) e `debt_movement`
 *   (parcelamento de fatura) **nunca** entram; também não entra um `regular` com categoria de
 *   tipo `transfer`/`debt` (contados em `excluded`).
 * - Categoria efetiva: a do lançamento; estorno sem categoria herda a da compra ligada
 *   (`relatedTransactionId`), para abater a categoria original. `a_classificar` conta como sem
 *   categoria.
 * - **Gastos** = Σ(−valor) dos lançamentos com categoria `expense`/`fee` + Σ(−valor) dos sem
 *   categoria com valor < 0 (ou estorno sem categoria). Estorno (valor > 0) numa categoria de
 *   gasto **abate** o gasto dela.
 * - **Receitas** = Σ valor dos lançamentos com categoria `income`. Entrada sem categoria fica
 *   *pendente* (`uncategorized.inflowCents`) e **não** vira receita sem decisão
 *   ("Crédito em conta" não é receita por padrão), salvo `uncategorizedInflow: 'income'`.
 * - **Resultado** = receitas − gastos.
 * - **Encargos** = parte dos gastos em categorias `fee` (`encargos.*`): já incluída em gastos e
 *   informada à parte.
 * - **Por categoria** (2 níveis): Σ grupos de gasto + `uncategorized.cents` = gastos (exato);
 *   Σ grupos de receita (+ entradas pendentes, se `income`) = receitas. Grupo pode ficar negativo
 *   (estornos maiores que compras); a UI esconde.
 * - **Maiores entidades**: gastos (sem encargos) agrupados pela entidade — `merchant.id` com o
 *   apelido quando existe; senão pela chave `merchantKey(descricao, conta)`, com o nome sugerido.
 * - **Gasto por entidade** (`expensesByMerchant`, para metas por entidade): **todas** as entidades
 *   já identificadas (`merchant.id`), sem corte. Mesma regra de gasto (só `regular`, estorno abate,
 *   sem transferência, caixinha nem movimento de dívida) e, como em `topMerchants`, sem encargos
 *   (IOF não conta no teto da entidade). Lançamento sem entidade não aparece. Valor líquido pode ser
 *   ≤ 0 (só estorno no mês). Ordem: valor decrescente, empate pelo id.
 * - **Parcelas antigas** (`committedCents`, etapa 06), em cada categoria/filha e em
 *   `expensesByMerchant`: a parte de `cents` que vem de lançamentos de parcela k/N com **k ≥ 2**
 *   (`installment.number ≥ 2`). É dívida de compra de meses anteriores, não compra nova; a 1ª
 *   parcela (1/N) e a compra à vista contam como compra nova. Mesma regra de gasto; um estorno que
 *   traga a própria parcela k ≥ 2 abate as parcelas antigas, sem parcela abate as compras novas.
 *   `cents − committedCents` = compras novas (pode ficar negativo com estorno maior que as compras
 *   novas). Parcela malformada (k < 1, k > N, não inteiro) conta como compra nova e gera aviso.
 */

export interface SummaryCategory {
  readonly id: string;
  readonly parentId: string | null;
  readonly name: string;
  readonly kind: CategoryKind;
  readonly color: string;
  readonly icon: string;
  readonly systemKey?: string | null;
}

export interface SummaryTransaction {
  readonly id: string;
  /** Data civil `AAAA-MM-DD`. */
  readonly date: string;
  /** Sinal do domínio (saída < 0). */
  readonly amountCents: number;
  readonly kind: LedgerKind;
  readonly categoryId: string | null;
  readonly description: string;
  readonly accountKind: StatementEntity;
  readonly lineClass?: string | null;
  readonly relatedTransactionId?: string | null;
  /** Entidade já identificada (com o apelido do Yuri). */
  readonly merchant?: { readonly id: string; readonly name: string } | null;
  /** Parcela k/N (`number` = k, `count` = N); `null`/ausente = compra à vista. */
  readonly installment?: { readonly number: number; readonly count: number } | null;
}

export interface SummaryOptions {
  /** Quantas entidades em `topMerchants` (padrão 5). */
  readonly topMerchants?: number;
  /** Entrada sem categoria: `pending` (padrão, não é receita) ou `income`. */
  readonly uncategorizedInflow?: 'pending' | 'income';
}

export interface CategoryChildTotal {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly cents: Cents;
  /** Parte de `cents` vinda de parcelas k/N com k ≥ 2 (compras de meses anteriores). */
  readonly committedCents: Cents;
  readonly count: number;
}

export interface CategoryGroupTotal {
  readonly id: string;
  readonly name: string;
  readonly kind: CategoryKind;
  readonly color: string;
  readonly icon: string;
  readonly cents: Cents;
  /** Parte de `cents` vinda de parcelas k/N com k ≥ 2 (soma das filhas). */
  readonly committedCents: Cents;
  readonly count: number;
  /** Filhas com movimento (o próprio grupo aparece aqui se houver lançamento direto nele). */
  readonly children: readonly CategoryChildTotal[];
}

export interface MerchantTotal {
  /** `merchant:<id>` ou a chave da entidade. */
  readonly key: string;
  readonly merchantId: string | null;
  readonly name: string;
  readonly cents: Cents;
  readonly count: number;
}

export interface MerchantExpense {
  readonly merchantId: string;
  /** Gasto líquido (compras − estornos), sem encargos. Pode ser ≤ 0. */
  readonly cents: Cents;
  /** Parte de `cents` vinda de parcelas k/N com k ≥ 2 (compras de meses anteriores). */
  readonly committedCents: Cents;
  readonly count: number;
}

export interface MonthlySummary {
  readonly month: string;
  readonly expensesCents: Cents;
  readonly incomeCents: Cents;
  readonly resultCents: Cents;
  readonly feesCents: Cents;
  /** Lançamentos `regular` do mês que entraram em gastos, receitas ou sem categoria. */
  readonly transactionCount: number;
  readonly expensesByCategory: readonly CategoryGroupTotal[];
  readonly incomeByCategory: readonly CategoryGroupTotal[];
  readonly uncategorized: {
    /** Lançamentos sem categoria (saídas + entradas). */
    readonly count: number;
    /** Saídas sem categoria (já somadas em gastos). */
    readonly cents: Cents;
    readonly inflowCount: number;
    /** Entradas sem categoria (pendentes; só somam em receitas com `uncategorizedInflow: 'income'`). */
    readonly inflowCents: Cents;
  };
  /** Fora de gastos/receitas: transferências e movimento de dívida. */
  readonly excluded: { readonly count: number };
  readonly topMerchants: readonly MerchantTotal[];
  /** Todas as entidades identificadas com gasto no mês (sem corte), para metas por entidade. */
  readonly expensesByMerchant: readonly MerchantExpense[];
  readonly warnings: readonly string[];
}

export interface MonthOverview {
  readonly month: string;
  readonly expensesCents: Cents;
  readonly incomeCents: Cents;
  readonly resultCents: Cents;
  readonly feesCents: Cents;
  readonly transactionCount: number;
  /** Algum lançamento (de qualquer tipo) no mês. */
  readonly hasData: boolean;
}

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** Valida `AAAA-MM`. */
export function parseMonth(month: string): { year: number; month: number } {
  const m = MONTH_RE.exec(month);
  if (!m) throw new RangeError(`Mês inválido (esperado AAAA-MM): ${month}`);
  return { year: Number(m[1]), month: Number(m[2]) };
}

/** `AAAA-MM` da data civil. */
export function monthOf(date: string): string {
  return parseCivilDate(date).slice(0, 7);
}

/** Os `count` meses que terminam em `until` (inclusive), do mais antigo ao mais novo. */
export function lastMonths(until: string, count: number): string[] {
  const { year, month } = parseMonth(until);
  if (!Number.isInteger(count) || count < 1 || count > 120) {
    throw new RangeError(`Quantidade de meses inválida: ${count}`);
  }
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const idx = year * 12 + (month - 1) - i;
    const d = civilDate(Math.floor(idx / 12), (idx % 12) + 1, 1);
    const p = toParts(d);
    out.push(`${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}`);
  }
  return out;
}

type Flow =
  | { readonly type: 'expense'; readonly categoryId: string | null; readonly fee: boolean }
  | { readonly type: 'income'; readonly categoryId: string }
  | { readonly type: 'inflow_pending' }
  | { readonly type: 'excluded' };

interface Ctx {
  readonly byId: ReadonlyMap<string, SummaryCategory>;
  readonly txById: ReadonlyMap<string, SummaryTransaction>;
  readonly warnings: string[];
}

function effectiveCategory(tx: SummaryTransaction, ctx: Ctx): SummaryCategory | null {
  let id = tx.categoryId;
  if (id === null && tx.lineClass === 'refund' && tx.relatedTransactionId) {
    id = ctx.txById.get(tx.relatedTransactionId)?.categoryId ?? null;
  }
  if (id === null) return null;
  const cat = ctx.byId.get(id);
  if (!cat) {
    ctx.warnings.push(
      `categoria desconhecida ${id} no lançamento ${tx.id}: tratado como sem categoria`,
    );
    return null;
  }
  if (cat.systemKey === SYSTEM_CATEGORY_KEYS.toReview) return null;
  return cat;
}

function flowOf(tx: SummaryTransaction, ctx: Ctx): Flow {
  if (tx.kind !== 'regular') return { type: 'excluded' };
  const cat = effectiveCategory(tx, ctx);
  if (cat) {
    if (cat.kind === 'expense') return { type: 'expense', categoryId: cat.id, fee: false };
    if (cat.kind === 'fee') return { type: 'expense', categoryId: cat.id, fee: true };
    if (cat.kind === 'income') return { type: 'income', categoryId: cat.id };
    return { type: 'excluded' };
  }
  if (tx.amountCents < 0 || tx.lineClass === 'refund') {
    return { type: 'expense', categoryId: null, fee: false };
  }
  return { type: 'inflow_pending' };
}

interface Acc {
  cents: number;
  committed: number;
  count: number;
}

function bump(map: Map<string, Acc>, key: string, value: number, committed: boolean) {
  const a = map.get(key) ?? { cents: 0, committed: 0, count: 0 };
  a.cents += value;
  if (committed) a.committed += value;
  a.count += 1;
  map.set(key, a);
}

/** Parcela k/N com k ≥ 2 (compra de mês anterior). Malformada: aviso e conta como compra nova. */
function isCommittedInstallment(tx: SummaryTransaction, ctx: Ctx): boolean {
  const inst = tx.installment;
  if (!inst) return false;
  const { number: k, count: n } = inst;
  if (!Number.isSafeInteger(k) || !Number.isSafeInteger(n) || k < 1 || k > n) {
    ctx.warnings.push(
      `parcela inválida (${String(k)}/${String(n)}) no lançamento ${tx.id}: tratada como compra nova`,
    );
    return false;
  }
  return k >= 2;
}

function groupTotals(
  leafTotals: ReadonlyMap<string, Acc>,
  byId: ReadonlyMap<string, SummaryCategory>,
): CategoryGroupTotal[] {
  const groups = new Map<
    string,
    {
      cat: SummaryCategory;
      cents: number;
      committed: number;
      count: number;
      children: CategoryChildTotal[];
    }
  >();
  for (const [id, acc] of leafTotals) {
    const cat = byId.get(id) as SummaryCategory;
    const parent = (cat.parentId ? byId.get(cat.parentId) : undefined) ?? cat;
    const g = groups.get(parent.id) ?? {
      cat: parent,
      cents: 0,
      committed: 0,
      count: 0,
      children: [],
    };
    g.cents += acc.cents;
    g.committed += acc.committed;
    g.count += acc.count;
    g.children.push({
      id: cat.id,
      name: cat.name,
      icon: cat.icon,
      cents: cents(acc.cents),
      committedCents: cents(acc.committed),
      count: acc.count,
    });
    groups.set(parent.id, g);
  }
  const byValue = <T extends { cents: number; name: string }>(a: T, b: T) =>
    b.cents - a.cents || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return [...groups.values()]
    .map((g) => ({
      id: g.cat.id,
      name: g.cat.name,
      kind: g.cat.kind,
      color: g.cat.color,
      icon: g.cat.icon,
      cents: cents(g.cents),
      committedCents: cents(g.committed),
      count: g.count,
      children: g.children.sort(byValue),
    }))
    .sort(byValue);
}

function buildCtx(
  transactions: readonly SummaryTransaction[],
  categories: readonly SummaryCategory[],
): Ctx {
  return {
    byId: new Map(categories.map((c) => [c.id, c])),
    txById: new Map(transactions.map((t) => [t.id, t])),
    warnings: [],
  };
}

function summarize(
  month: string,
  monthTxs: readonly SummaryTransaction[],
  ctx: Ctx,
  options: SummaryOptions,
): MonthlySummary {
  const pendingIsIncome = options.uncategorizedInflow === 'income';
  const top = options.topMerchants ?? 5;
  let expenses = 0;
  let income = 0;
  let fees = 0;
  let counted = 0;
  let excluded = 0;
  const unc = { count: 0, cents: 0, inflowCount: 0, inflowCents: 0 };
  const expenseLeaves = new Map<string, Acc>();
  const incomeLeaves = new Map<string, Acc>();
  const merchants = new Map<string, Acc & { id: string | null; name: string }>();
  const byMerchantId = new Map<string, Acc>();

  for (const tx of monthTxs) {
    if (!Number.isSafeInteger(tx.amountCents)) {
      throw new RangeError(`valor inválido no lançamento ${tx.id}: ${tx.amountCents}`);
    }
    const f = flowOf(tx, ctx);
    if (f.type === 'excluded') {
      excluded++;
      continue;
    }
    counted++;
    if (f.type === 'inflow_pending') {
      unc.count++;
      unc.inflowCount++;
      unc.inflowCents += tx.amountCents;
      if (pendingIsIncome) income += tx.amountCents;
      continue;
    }
    if (f.type === 'income') {
      income += tx.amountCents;
      bump(incomeLeaves, f.categoryId, tx.amountCents, isCommittedInstallment(tx, ctx));
      continue;
    }
    const spent = -tx.amountCents;
    const committed = isCommittedInstallment(tx, ctx);
    expenses += spent;
    if (f.fee) fees += spent;
    if (f.categoryId === null) {
      unc.count++;
      unc.cents += spent;
    } else {
      bump(expenseLeaves, f.categoryId, spent, committed);
    }
    if (!f.fee && tx.merchant) bump(byMerchantId, tx.merchant.id, spent, committed);
    if (!f.fee && top > 0) {
      const m = tx.merchant
        ? { key: `merchant:${tx.merchant.id}`, id: tx.merchant.id, name: tx.merchant.name }
        : (() => {
            const d = describeMerchant(tx.description, tx.accountKind);
            return { key: d.key, id: null, name: d.displayName };
          })();
      const a = merchants.get(m.key) ?? {
        cents: 0,
        committed: 0,
        count: 0,
        id: m.id,
        name: m.name,
      };
      a.cents += spent;
      a.count += 1;
      merchants.set(m.key, a);
    }
  }

  const topMerchants = [...merchants.entries()]
    .filter(([, a]) => a.cents > 0)
    .sort(([ka, a], [kb, b]) => b.cents - a.cents || (ka < kb ? -1 : ka > kb ? 1 : 0))
    .slice(0, Math.max(0, top))
    .map(([key, a]) => ({
      key,
      merchantId: a.id,
      name: a.name,
      cents: cents(a.cents),
      count: a.count,
    }));

  return {
    month,
    expensesCents: cents(expenses),
    incomeCents: cents(income),
    resultCents: cents(income - expenses),
    feesCents: cents(fees),
    transactionCount: counted,
    expensesByCategory: groupTotals(expenseLeaves, ctx.byId),
    incomeByCategory: groupTotals(incomeLeaves, ctx.byId),
    uncategorized: {
      count: unc.count,
      cents: cents(unc.cents),
      inflowCount: unc.inflowCount,
      inflowCents: cents(unc.inflowCents),
    },
    excluded: { count: excluded },
    topMerchants,
    expensesByMerchant: [...byMerchantId.entries()]
      .sort(([ia, a], [ib, b]) => b.cents - a.cents || (ia < ib ? -1 : ia > ib ? 1 : 0))
      .map(([merchantId, a]) => ({
        merchantId,
        cents: cents(a.cents),
        committedCents: cents(a.committed),
        count: a.count,
      })),
    warnings: [...new Set(ctx.warnings)],
  };
}

export interface MonthlySummaryInput {
  readonly month: string;
  /** Pode trazer lançamentos de outros meses (são ignorados; servem para achar a compra de um estorno). */
  readonly transactions: readonly SummaryTransaction[];
  readonly categories: readonly SummaryCategory[];
  readonly options?: SummaryOptions;
}

export function monthlySummary(input: MonthlySummaryInput): MonthlySummary {
  parseMonth(input.month);
  const ctx = buildCtx(input.transactions, input.categories);
  const monthTxs = input.transactions.filter((t) => monthOf(t.date) === input.month);
  return summarize(input.month, monthTxs, ctx, input.options ?? {});
}

export interface OverviewInput {
  /** Último mês da série (`AAAA-MM`). */
  readonly until: string;
  /** Quantidade de meses (padrão 6). */
  readonly months?: number;
  readonly transactions: readonly SummaryTransaction[];
  readonly categories: readonly SummaryCategory[];
  readonly options?: SummaryOptions;
}

/** Série mensal (padrão: 6 meses terminando em `until`), do mais antigo ao mais novo. */
export function overview(input: OverviewInput): MonthOverview[] {
  const months = lastMonths(input.until, input.months ?? 6);
  const ctx = buildCtx(input.transactions, input.categories);
  const buckets = new Map<string, SummaryTransaction[]>(months.map((m) => [m, []]));
  for (const t of input.transactions) buckets.get(monthOf(t.date))?.push(t);
  return months.map((m) => {
    const txs = buckets.get(m) ?? [];
    const s = summarize(m, txs, ctx, { ...input.options, topMerchants: 0 });
    return {
      month: m,
      expensesCents: s.expensesCents,
      incomeCents: s.incomeCents,
      resultCents: s.resultCents,
      feesCents: s.feesCents,
      transactionCount: s.transactionCount,
      hasData: txs.length > 0,
    };
  });
}
