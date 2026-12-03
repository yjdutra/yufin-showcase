import {
  type Account,
  ApiError,
  type Invoice,
  type InvoiceDetail,
  type ListInvoicesQuerySchema,
  type ListTransactionsQuerySchema,
  type Transaction,
  type TransactionPage,
} from '@yufin/contracts';
import { addDays, civilDateAt, parseCivilDate, SAO_PAULO } from '@yufin/domain';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  max,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { z } from 'zod';
import type { Db } from '../db/client.ts';
import {
  type AccountRow,
  accounts,
  balanceSnapshots,
  categories,
  type InvoiceRow,
  importBatches,
  invoices,
  type TransactionRow,
  transactions,
} from '../db/schema/index.ts';
import { ErrorCode } from '../http/error-handler.ts';
import { snapshotPrecedence } from './balance-snapshots.ts';
import { decodeCursor, encodeCursor, escapeLike } from './cursor.ts';
import type { ImportDomain } from './import-domain.ts';
import { categoryRef, loadTransactionRefs, type TransactionRefs } from './refs.ts';

/** Leituras do livro-razão (contas, faturas, lançamentos). Sem regra de negócio: usa a porta. */

export type ParsedListTransactions = z.output<typeof ListTransactionsQuerySchema>;
export type ParsedListInvoices = z.output<typeof ListInvoicesQuerySchema>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function notFound(what: string): ApiError {
  return new ApiError(404, ErrorCode.NOT_FOUND, `${what} não encontrado.`);
}

export function todayAt(now: Date): string {
  return civilDateAt(now, SAO_PAULO);
}

// ---------------------------------------------------------------------------------------------
// Lançamentos

export function toTransactionDto(row: TransactionRow, refs: TransactionRefs): Transaction {
  return {
    id: row.id,
    accountId: row.accountId,
    date: row.date,
    amountCents: row.amountCents,
    description: row.descriptionRaw,
    kind: row.kind,
    transferId: row.transferId,
    installment:
      row.installmentNumber !== null && row.installmentCount !== null
        ? { index: row.installmentNumber, count: row.installmentCount }
        : null,
    lineClass: row.lineClass,
    relatedTransactionId: row.relatedTransactionId,
    merchant: row.merchantId === null ? null : (refs.merchants.get(row.merchantId) ?? null),
    category: categoryRef(refs.categories, row.categoryId),
    categorySource: row.categorySource,
    categoryRuleId: row.categoryRuleId,
    invoiceId: row.invoiceId,
    notes: row.notes,
    importBatchId: row.importBatchId,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    deletedReason: row.deletedReason,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** DTOs com categoria e entidade resolvidas (pode rodar dentro de uma transação). */
export async function transactionDtos(
  db: Db,
  rows: readonly TransactionRow[],
): Promise<Transaction[]> {
  const refs = await loadTransactionRefs(db, rows);
  return rows.map((r) => toTransactionDto(r, refs));
}

export async function findTransaction(db: Db, id: string): Promise<TransactionRow | null> {
  const [row] = await db.select().from(transactions).where(eq(transactions.id, id)).limit(1);
  return row ?? null;
}

export async function listTransactions(
  db: Db,
  q: ParsedListTransactions,
  domain: ImportDomain,
): Promise<TransactionPage> {
  const where: SQL[] = [];
  if (q.from !== undefined) where.push(gte(transactions.date, q.from));
  if (q.to !== undefined) where.push(lte(transactions.date, q.to));
  if (q.accountId !== undefined) where.push(eq(transactions.accountId, q.accountId));
  if (q.invoiceId !== undefined) where.push(eq(transactions.invoiceId, q.invoiceId));
  if (q.kind !== undefined) where.push(eq(transactions.kind, q.kind));
  if (q.merchantId !== undefined) where.push(eq(transactions.merchantId, q.merchantId));
  if (q.categoryId !== undefined) {
    // Um grupo inclui as filhas (inclusive apagadas: o lançamento pode apontar para uma).
    where.push(
      sql`${transactions.categoryId} in (select ${categories.id} from ${categories} where ${categories.id} = ${q.categoryId} or ${categories.parentId} = ${q.categoryId})`,
    );
  }
  if (q.uncategorized === true) {
    where.push(isNull(transactions.categoryId), eq(transactions.kind, 'regular'));
  }
  if (!q.includeDeleted) where.push(isNull(transactions.deletedAt));
  if (q.q !== undefined) {
    const raw = `%${escapeLike(q.q)}%`;
    const norm = `%${escapeLike(domain.normalizeDescription(q.q))}%`;
    where.push(
      sql`(${transactions.descriptionRaw} ilike ${raw} or ${transactions.descriptionNorm} like ${norm})`,
    );
  }
  if (q.cursor !== undefined) {
    const [date, id] = decodeCursor(q.cursor, 2) as [string, string];
    if (!DATE_RE.test(date) || !UUID_RE.test(id)) {
      throw new ApiError(400, ErrorCode.BAD_REQUEST, 'Cursor inválido.');
    }
    where.push(
      sql`(${transactions.date} < ${date} or (${transactions.date} = ${date} and ${transactions.id} < ${id}))`,
    );
  }

  const rows = await db
    .select()
    .from(transactions)
    .where(and(...where))
    .orderBy(desc(transactions.date), desc(transactions.id))
    .limit(q.limit + 1);

  const page = rows.slice(0, q.limit);
  const last = page.at(-1);
  return {
    items: await transactionDtos(db, page),
    nextCursor: rows.length > q.limit && last ? encodeCursor([last.date, last.id]) : null,
  };
}

// ---------------------------------------------------------------------------------------------
// Contas

export async function findAccount(db: Db, id: string): Promise<AccountRow | null> {
  const [row] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, id), isNull(accounts.deletedAt)))
    .limit(1);
  return row ?? null;
}

/**
 * Saldo = âncora vigente (`balance_snapshots`, `snapshotPrecedence`) + Σ lançamentos não apagados com data posterior
 * à âncora (ADR 0012). Sem âncora → `null`. Conta `savings` (Caixinha): âncora + aplicações −
 * resgates (linhas `reserve` da conta corrente) depois dela e até `today`, como `savingsProgress`
 * (ADR 0016).
 */
export async function listAccounts(db: Db, today: string, onlyId?: string): Promise<Account[]> {
  const rows = await db
    .select()
    .from(accounts)
    .where(
      and(isNull(accounts.deletedAt), onlyId === undefined ? undefined : eq(accounts.id, onlyId)),
    )
    .orderBy(asc(accounts.kind), desc(accounts.isPrimary), asc(accounts.createdAt));
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const stats = await db
    .select({
      accountId: transactions.accountId,
      count: sql<number>`count(*)::int`.mapWith(Number),
      first: sql<string | null>`min(${transactions.date})::text`,
      last: sql<string | null>`max(${transactions.date})::text`,
    })
    .from(transactions)
    .where(and(inArray(transactions.accountId, ids), isNull(transactions.deletedAt)))
    .groupBy(transactions.accountId);
  const statsBy = new Map(stats.map((s) => [s.accountId, s]));

  const anchors = await db
    .select()
    .from(balanceSnapshots)
    .where(and(inArray(balanceSnapshots.accountId, ids), isNull(balanceSnapshots.deletedAt)))
    .orderBy(...snapshotPrecedence());
  const anchorBy = new Map<string, (typeof anchors)[number]>();
  for (const a of anchors) if (!anchorBy.has(a.accountId)) anchorBy.set(a.accountId, a);

  const out: Account[] = [];
  for (const row of rows) {
    const st = statsBy.get(row.id);
    const anchor = anchorBy.get(row.id);
    let balance: Account['balance'] = null;
    if (anchor && row.kind === 'savings') {
      // Caixinha (ADR 0016): sem lançamentos próprios; aplicações e resgates são as linhas
      // `reserve` da conta corrente (saída da conta = entrada na Caixinha).
      const [after] = await db
        .select({
          sum: sql<string>`coalesce(sum(-${transactions.amountCents}), 0)::text`,
          last: sql<string | null>`max(${transactions.date})::text`,
        })
        .from(transactions)
        .innerJoin(accounts, eq(accounts.id, transactions.accountId))
        .where(
          and(
            eq(accounts.kind, 'checking'),
            isNull(accounts.deletedAt),
            eq(transactions.lineClass, 'reserve'),
            isNull(transactions.deletedAt),
            gt(transactions.date, anchor.asOf),
            // Fluxo com data futura não entra no saldo (como `savingsProgress`).
            lte(transactions.date, today),
          ),
        );
      const lastDate = after?.last ?? null;
      balance = {
        cents: anchor.balanceCents + Number(after?.sum ?? '0'),
        asOf: lastDate !== null && lastDate > anchor.asOf ? lastDate : anchor.asOf,
        anchor: { date: anchor.asOf, cents: anchor.balanceCents, source: anchor.source },
      };
    } else if (anchor) {
      const [after] = await db
        .select({
          sum: sql<string>`coalesce(sum(${transactions.amountCents}), 0)::text`,
        })
        .from(transactions)
        .where(
          and(
            eq(transactions.accountId, row.id),
            isNull(transactions.deletedAt),
            gt(transactions.date, anchor.asOf),
          ),
        );
      const lastDate = st?.last ?? null;
      balance = {
        cents: anchor.balanceCents + Number(after?.sum ?? '0'),
        asOf: lastDate !== null && lastDate > anchor.asOf ? lastDate : anchor.asOf,
        anchor: { date: anchor.asOf, cents: anchor.balanceCents, source: anchor.source },
      };
    }
    out.push(toAccountDto(row, balance, st?.first ?? null, st?.last ?? null, st?.count ?? 0));
  }
  return out;
}

export function toAccountDto(
  row: AccountRow,
  balance: Account['balance'],
  firstTransactionDate: string | null,
  lastTransactionDate: string | null,
  transactionCount: number,
): Account {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    institution: row.institution,
    isPrimary: row.isPrimary,
    cycleStrategy: row.cycleStrategy,
    dueDay: row.dueDay,
    closingOffsetDays: row.cycleDays,
    creditLimitCents: row.creditLimitCents,
    balance,
    firstTransactionDate,
    lastTransactionDate,
    transactionCount,
    createdAt: row.createdAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------------------------
// Faturas

const PAYMENT_GRACE_DAYS = 3;

async function summarize(
  db: Db,
  rows: InvoiceRow[],
  today: string,
  domain: ImportDomain,
): Promise<Invoice[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const lines = await db
    .select({
      invoiceId: transactions.invoiceId,
      amountCents: transactions.amountCents,
      kind: transactions.kind,
      lineClass: transactions.lineClass,
      transferId: transactions.transferId,
    })
    .from(transactions)
    .where(and(inArray(transactions.invoiceId, ids), isNull(transactions.deletedAt)));
  const linesBy = new Map<string, typeof lines>();
  for (const l of lines) {
    if (l.invoiceId === null) continue;
    const list = linesBy.get(l.invoiceId) ?? [];
    list.push(l);
    linesBy.set(l.invoiceId, list);
  }

  const imported = await db
    .select({ invoiceId: importBatches.invoiceId, at: max(importBatches.createdAt) })
    .from(importBatches)
    .where(and(inArray(importBatches.invoiceId, ids), isNull(importBatches.deletedAt)))
    .groupBy(importBatches.invoiceId);
  const importedBy = new Map(imported.map((i) => [i.invoiceId, i.at]));

  // Pagamentos candidatos: pernas pareadas do cartão que reduzem a dívida, na janela de cada fatura.
  const accountIds = [...new Set(rows.map((r) => r.accountId))];
  const minEnd = rows.reduce(
    (m, r) => (r.periodEnd < m ? r.periodEnd : m),
    rows[0]?.periodEnd ?? '',
  );
  const maxDue = rows.reduce((m, r) => (r.dueDate > m ? r.dueDate : m), '');
  const payments = await db
    .select({
      accountId: transactions.accountId,
      date: transactions.date,
      amountCents: transactions.amountCents,
      lineClass: transactions.lineClass,
    })
    .from(transactions)
    .where(
      and(
        inArray(transactions.accountId, accountIds),
        isNull(transactions.deletedAt),
        eq(transactions.kind, 'transfer'),
        sql`${transactions.transferId} is not null`,
        gt(transactions.amountCents, 0),
        gt(transactions.date, minEnd),
        lte(transactions.date, addDays(parseCivilDate(maxDue), PAYMENT_GRACE_DAYS)),
      ),
    );

  return rows.map((row) => {
    const until = addDays(parseCivilDate(row.dueDate), PAYMENT_GRACE_DAYS);
    const own = linesBy.get(row.id) ?? [];
    const summary = domain.invoiceSummary({
      dueDate: row.dueDate,
      periodStart: row.periodStart,
      periodEnd: row.periodEnd,
      lines: own.map(({ amountCents, kind, lineClass, transferId }) => ({
        amountCents,
        kind,
        lineClass,
        transferId,
      })),
      payments: payments
        .filter((p) => p.accountId === row.accountId && p.date > row.periodEnd && p.date <= until)
        .map(({ date, amountCents, lineClass }) => ({ date, amountCents, lineClass })),
      today,
    });
    return {
      id: row.id,
      accountId: row.accountId,
      dueDate: row.dueDate,
      periodStart: row.periodStart,
      periodEnd: row.periodEnd,
      ...summary,
      transactionCount: own.length,
      lastImportedAt: importedBy.get(row.id)?.toISOString() ?? null,
    };
  });
}

export async function listInvoices(
  db: Db,
  q: ParsedListInvoices,
  today: string,
  domain: ImportDomain,
): Promise<Invoice[]> {
  const where: SQL[] = [isNull(invoices.deletedAt)];
  if (q.accountId !== undefined) where.push(eq(invoices.accountId, q.accountId));
  if (q.dueFrom !== undefined) where.push(gte(invoices.dueDate, q.dueFrom));
  if (q.dueTo !== undefined) where.push(lte(invoices.dueDate, q.dueTo));
  const rows = await db
    .select()
    .from(invoices)
    .where(and(...where))
    .orderBy(desc(invoices.dueDate), asc(invoices.id));
  return summarize(db, rows, today, domain);
}

export async function getInvoice(
  db: Db,
  id: string,
  today: string,
  domain: ImportDomain,
): Promise<InvoiceDetail> {
  const [row] = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, id), isNull(invoices.deletedAt)))
    .limit(1);
  if (!row) throw notFound('Fatura');
  const [summary] = await summarize(db, [row], today, domain);
  const sameCard = and(eq(invoices.accountId, row.accountId), isNull(invoices.deletedAt));
  const [prev] = await db
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(sameCard, lt(invoices.dueDate, row.dueDate)))
    .orderBy(desc(invoices.dueDate))
    .limit(1);
  const [next] = await db
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(sameCard, gt(invoices.dueDate, row.dueDate)))
    .orderBy(asc(invoices.dueDate))
    .limit(1);
  return {
    ...(summary as Invoice),
    previousId: prev?.id ?? null,
    nextId: next?.id ?? null,
  };
}
