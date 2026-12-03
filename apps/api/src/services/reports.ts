import type {
  CategoryAmount,
  CategoryGroupAmount,
  MerchantRef,
  MonthlyReport,
  Overview,
  PixCreditCost,
  PixCreditCostItem,
} from '@yufin/contracts';
import {
  costBasisPoints,
  daysInMonth,
  lastMonths,
  type MonthlySummary,
  monthlySummary,
  type PixCostLine,
  parseMonth,
  pixCreditCost,
  type SummaryCategory,
  type SummaryTransaction,
} from '@yufin/domain';
import { and, eq, gte, inArray, isNull, lte, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { accounts, categories, merchants, transactions } from '../db/schema/index.ts';
import { statementKindColumn } from './account-kind.ts';
import { type CategoryIndex, categoryRef, loadCategoryIndex, loadMerchantRefs } from './refs.ts';

/**
 * Relatórios (Marco B). As fórmulas (o que é gasto, receita, encargo, estorno; custo do Pix no
 * crédito) são do domínio (`monthlySummary`, `pixCreditCost`); aqui só se carrega o que elas
 * precisam e se traduz para os contratos.
 */

const TOP_MERCHANTS = 10;

export function monthRange(month: string): { from: string; to: string } {
  const { year, month: m } = parseMonth(month);
  const mm = String(m).padStart(2, '0');
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${daysInMonth(year, m)}` };
}

async function summaryCategories(db: Db): Promise<SummaryCategory[]> {
  const rows = await db.select().from(categories);
  return rows.map((c) => ({
    id: c.id,
    parentId: c.parentId,
    name: c.name,
    kind: c.kind,
    color: c.color,
    icon: c.icon,
    systemKey: c.systemKey,
  }));
}

/** Lançamentos vivos do período + as compras a que os estornos do período se referem. */
async function summaryTransactions(
  db: Db,
  from: string,
  to: string,
): Promise<SummaryTransaction[]> {
  const select = (where: SQL | undefined) =>
    db
      .select({
        id: transactions.id,
        date: transactions.date,
        amountCents: transactions.amountCents,
        kind: transactions.kind,
        categoryId: transactions.categoryId,
        description: transactions.descriptionRaw,
        accountKind: statementKindColumn(),
        lineClass: transactions.lineClass,
        relatedTransactionId: transactions.relatedTransactionId,
        installmentNumber: transactions.installmentNumber,
        installmentCount: transactions.installmentCount,
        merchantId: merchants.id,
        merchantName: merchants.displayName,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .leftJoin(merchants, eq(merchants.id, transactions.merchantId))
      .where(and(isNull(transactions.deletedAt), isNull(accounts.deletedAt), where));
  const rows = await select(and(gte(transactions.date, from), lte(transactions.date, to)));
  const have = new Set(rows.map((r) => r.id));
  const related = [
    ...new Set(
      rows.flatMap((r) =>
        r.relatedTransactionId !== null && !have.has(r.relatedTransactionId)
          ? [r.relatedTransactionId]
          : [],
      ),
    ),
  ];
  const extra = related.length === 0 ? [] : await select(inArray(transactions.id, related));
  return [...rows, ...extra].map((r) => ({
    id: r.id,
    date: r.date,
    amountCents: r.amountCents,
    kind: r.kind,
    categoryId: r.categoryId,
    description: r.description,
    accountKind: r.accountKind,
    lineClass: r.lineClass,
    relatedTransactionId: r.relatedTransactionId,
    merchant: r.merchantId === null ? null : { id: r.merchantId, name: r.merchantName ?? '' },
    // Parcela k/N: k ≥ 2 vira "parcela antiga" (committedCents) no resumo (etapa 06).
    installment:
      r.installmentNumber === null || r.installmentCount === null
        ? null
        : { number: r.installmentNumber, count: r.installmentCount },
  }));
}

function groupAmounts(
  groups: MonthlySummary['expensesByCategory'],
  index: CategoryIndex,
): CategoryGroupAmount[] {
  const out: CategoryGroupAmount[] = [];
  for (const g of groups) {
    const category = categoryRef(index, g.id);
    if (!category) continue;
    const children: CategoryAmount[] = [];
    for (const c of g.children) {
      const ref = categoryRef(index, c.id);
      if (ref) children.push({ category: ref, cents: c.cents, count: c.count });
    }
    out.push({ category, cents: g.cents, count: g.count, children });
  }
  return out;
}

async function summarizeMonth(
  db: Db,
  month: string,
  cats: SummaryCategory[],
): Promise<{ summary: MonthlySummary; from: string; to: string }> {
  const { from, to } = monthRange(month);
  const txs = await summaryTransactions(db, from, to);
  const summary = monthlySummary({
    month,
    transactions: txs,
    categories: cats,
    options: { topMerchants: TOP_MERCHANTS },
  });
  return { summary, from, to };
}

/**
 * Resumos de vários meses (carrega os lançamentos do intervalo uma vez). Base do gasto por alvo das
 * metas (`expensesByCategory` / `expensesByMerchant`) e do histórico do plano.
 */
export async function summarizeMonths(
  db: Db,
  months: readonly string[],
): Promise<Map<string, MonthlySummary>> {
  const out = new Map<string, MonthlySummary>();
  if (months.length === 0) return out;
  const sorted = [...months].sort();
  const cats = await summaryCategories(db);
  const txs = await summaryTransactions(
    db,
    monthRange(sorted[0] as string).from,
    monthRange(sorted.at(-1) as string).to,
  );
  for (const month of sorted) {
    out.set(
      month,
      monthlySummary({ month, transactions: txs, categories: cats, options: { topMerchants: 0 } }),
    );
  }
  return out;
}

export async function monthlyReport(db: Db, month: string): Promise<MonthlyReport> {
  const cats = await summaryCategories(db);
  const { summary: s, from, to } = await summarizeMonth(db, month, cats);
  const index = await loadCategoryIndex(db);
  const refs = await loadMerchantRefs(
    db,
    s.topMerchants.map((m) => m.merchantId),
  );
  return {
    month,
    from,
    to,
    expensesCents: s.expensesCents,
    incomeCents: s.incomeCents,
    netCents: s.resultCents,
    feesCents: s.feesCents,
    transactionCount: s.transactionCount,
    expensesByCategory: groupAmounts(s.expensesByCategory, index),
    incomeByCategory: groupAmounts(s.incomeByCategory, index),
    uncategorized: {
      count: s.uncategorized.count,
      expensesCents: s.uncategorized.cents,
      inflowCount: s.uncategorized.inflowCount,
      inflowCents: s.uncategorized.inflowCents,
    },
    topMerchants: s.topMerchants.flatMap((m) => {
      const ref = m.merchantId === null ? undefined : refs.get(m.merchantId);
      return ref ? [{ merchant: ref, cents: m.cents, count: m.count }] : [];
    }),
  };
}

export async function overviewReport(db: Db, until: string, count: number): Promise<Overview> {
  const months = lastMonths(until, count);
  const cats = await summaryCategories(db);
  const first = monthRange(months[0] as string).from;
  const last = monthRange(until).to;
  const txs = await summaryTransactions(db, first, last);
  return {
    months: months.map((month) => {
      const s = monthlySummary({
        month,
        transactions: txs,
        categories: cats,
        options: { topMerchants: 0 },
      });
      return {
        month,
        expensesCents: s.expensesCents,
        incomeCents: s.incomeCents,
        netCents: s.resultCents,
        feesCents: s.feesCents,
        transactionCount: s.transactionCount,
        uncategorizedCount: s.uncategorized.count,
      };
    }),
  };
}

// ---------------------------------------------------------------------------------------------
// Custo do Pix no crédito

const ACCOUNT_CLASSES = ['pix_credit_deposit', 'pix_sent', 'account_credit'];
const CARD_CLASSES = ['pix_credit', 'credit_limit_conversion'];

/** `Identificador` do Nubank, guardado na chave de idempotência da conta (`v1:[uuid, sinal, n]`). */
function externalIdFromKey(key: string | null): string | null {
  if (key === null || !key.startsWith('v1:')) return null;
  try {
    const tuple = JSON.parse(key.slice(3)) as unknown;
    return Array.isArray(tuple) && typeof tuple[0] === 'string' ? tuple[0] : null;
  } catch {
    return null;
  }
}

export async function pixCreditCostReport(
  db: Db,
  range: { from: string; to: string },
): Promise<PixCreditCost> {
  // O domínio casa sobre todas as linhas (faturas futuras inclusive, conta sem filtro de mês):
  // filtrar antes mudaria o casamento guloso nas bordas. O período filtra o resultado.
  const base = (kind: 'checking' | 'credit_card', classes: string[]) =>
    db
      .select({
        id: transactions.id,
        date: transactions.date,
        amountCents: transactions.amountCents,
        description: transactions.descriptionRaw,
        idempotencyKey: transactions.idempotencyKey,
        installmentNumber: transactions.installmentNumber,
        installmentCount: transactions.installmentCount,
        merchantId: transactions.merchantId,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(
        and(
          isNull(transactions.deletedAt),
          isNull(accounts.deletedAt),
          eq(accounts.kind, kind),
          inArray(transactions.lineClass, classes),
        ),
      );
  const accountRows = await base('checking', ACCOUNT_CLASSES);
  const cardRows = await base('credit_card', CARD_CLASSES);

  const toLine = (r: (typeof accountRows)[number], withExternal: boolean): PixCostLine => ({
    id: r.id,
    date: r.date,
    amountCents: r.amountCents,
    description: r.description,
    externalId: withExternal ? externalIdFromKey(r.idempotencyKey) : null,
    installment:
      r.installmentNumber !== null && r.installmentCount !== null
        ? { number: r.installmentNumber, count: r.installmentCount }
        : null,
  });
  const report = pixCreditCost({
    account: accountRows.map((r) => toLine(r, true)),
    card: cardRows.map((r) => toLine(r, false)),
  });

  const inRange = (d: string) => d >= range.from && d <= range.to;
  const merchantOf = new Map(accountRows.map((r) => [r.id, r.merchantId]));
  const refs = await loadMerchantRefs(db, merchantOf.values());
  const refFor = (ids: readonly string[]): MerchantRef | null => {
    for (const id of [...ids].reverse()) {
      const m = merchantOf.get(id);
      if (m) return refs.get(m) ?? null;
    }
    return null;
  };

  const items: PixCreditCostItem[] = report.items
    .filter((i) => inRange(i.date))
    .map((i) => ({
      source: i.source,
      pixTransactionId: i.accountLineIds.at(-1) as string,
      date: i.date,
      merchant: refFor(i.accountLineIds),
      payee: i.payee,
      principalCents: i.principalCents,
      chargedCents: i.cardTotalCents,
      costCents: i.costCents,
      costRateBps: i.principalCents > 0 ? i.costBps : null,
      installmentCount: i.installments,
      cardTransactionIds: [...i.cardLineIds],
      complete: !i.estimated,
      firstCardDate: i.firstCardDate,
    }));

  const totals = (list: readonly PixCreditCostItem[]) => {
    const principal = list.reduce((n, i) => n + i.principalCents, 0);
    const charged = list.reduce((n, i) => n + i.chargedCents, 0);
    return {
      principalCents: principal,
      chargedCents: charged,
      costCents: charged - principal,
      costRateBps: principal > 0 ? costBasisPoints(charged - principal, principal) : null,
    };
  };
  const groups = new Map<string, PixCreditCostItem[]>();
  for (const i of items) {
    const k = `${i.source}|${i.merchant?.id ?? i.payee}`;
    const list = groups.get(k) ?? [];
    list.push(i);
    groups.set(k, list);
  }
  const byPayee = [...groups.values()]
    .map((list) => {
      const first = list[0] as PixCreditCostItem;
      return {
        source: first.source,
        merchant: first.merchant,
        payee: first.payee,
        count: list.length,
        ...totals(list),
      };
    })
    .sort((a, b) => b.costCents - a.costCents || a.payee.localeCompare(b.payee));

  return {
    from: range.from,
    to: range.to,
    ...totals(items),
    count: items.length,
    byPayee,
    items,
    unmatched: {
      pixTransactionIds: report.unmatched.account
        .filter((u) => inRange(u.date))
        .flatMap((u) => [...u.accountLineIds]),
      cardTransactionIds: report.unmatched.card
        .filter((u) => inRange(u.firstCardDate))
        .flatMap((u) => [...u.cardLineIds]),
    },
    assumptions: [...report.assumptions],
    warnings: report.warnings.map((message) => ({ code: 'PIX_CREDIT_COST', message })),
  };
}
