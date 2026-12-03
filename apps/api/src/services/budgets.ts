import {
  ApiError,
  type Budget,
  type BudgetCategoryLabel,
  type BudgetStatus,
  type BudgetStatusItem,
  type BudgetTarget,
  type CategoryColor,
  type CategoryIcon,
  type DeleteBudgetResult,
  type ListBudgetsQuerySchema,
  PlanErrorCode,
  type SetBudgetBodySchema,
  type SetBudgetResult,
} from '@yufin/contracts';
import {
  type BudgetLimit,
  type BudgetStatusKind,
  budgetSpentBreakdown,
  budgetStatus,
  compareMonths,
  daysInMonthOf,
  freeWithinBudgetsCents,
  type MonthlySummary,
  monthOf,
  resolveBudgets,
  shiftMonth,
  uncappedSpending,
} from '@yufin/domain';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Caller } from '../caller.ts';
import type { Db } from '../db/client.ts';
import { newId } from '../db/ids.ts';
import { type BudgetRow, budgets, merchants } from '../db/schema/index.ts';
import { ErrorCode } from '../http/error-handler.ts';
import { notFound } from './ledger-read.ts';
import { runMutation } from './mutation.ts';
import { type CategoryIndex, loadCategoryIndex } from './refs.ts';
import { summarizeMonths } from './reports.ts';

/**
 * Metas mensais (tetos) por categoria ou entidade (Etapa 04, ADR 0016). Vigência, gasto do alvo
 * (parcelas antigas × compras novas), status, "livre nos limites" e "sem limite" vêm do domínio
 * (`resolveBudgets`, `budgetSpentBreakdown`, `budgetStatus`, `freeWithinBudgetsCents`,
 * `uncappedSpending`); aqui só se grava, carrega e traduz para os contratos.
 */

export type ParsedListBudgets = z.output<typeof ListBudgetsQuerySchema>;
export type ParsedSetBudget = z.output<typeof SetBudgetBodySchema>;

/** Serializa as escritas de metas (fechar/substituir linhas do mesmo alvo). */
const BUDGETS_LOCK = 'yufin.budgets';

const bump = () => ({ version: sql`${budgets.version} + 1`, updatedAt: sql`now()` });

export function toBudgetLimit(row: BudgetRow): BudgetLimit {
  return {
    id: row.id,
    target:
      row.targetType === 'category'
        ? { type: 'category', categoryId: row.categoryId as string }
        : { type: 'merchant', merchantId: row.merchantId as string },
    amountCents: row.amountCents,
    monthFrom: row.monthFrom,
    monthTo: row.monthTo,
  };
}

/** Linhas vivas (todas, ou de um tipo de alvo). */
export async function loadBudgetRows(
  db: Db,
  targetType?: BudgetRow['targetType'],
): Promise<BudgetRow[]> {
  return db
    .select()
    .from(budgets)
    .where(
      and(
        isNull(budgets.deletedAt),
        targetType === undefined ? undefined : eq(budgets.targetType, targetType),
      ),
    )
    .orderBy(asc(budgets.monthFrom), asc(budgets.id));
}

// ---------------------------------------------------------------------------------------------
// Alvo resolvido (nome, cor e ícone)

interface MerchantInfo {
  displayName: string;
  categoryId: string | null;
  deleted: boolean;
}

export interface TargetContext {
  categories: CategoryIndex;
  merchants: ReadonlyMap<string, MerchantInfo>;
}

export async function loadTargetContext(
  db: Db,
  rows: readonly BudgetRow[],
): Promise<TargetContext> {
  const categoryIndex = await loadCategoryIndex(db);
  const ids = [...new Set(rows.flatMap((r) => (r.merchantId === null ? [] : [r.merchantId])))];
  const merchantRows =
    ids.length === 0
      ? []
      : await db
          .select({
            id: merchants.id,
            displayName: merchants.displayName,
            categoryId: merchants.categoryId,
            deletedAt: merchants.deletedAt,
          })
          .from(merchants)
          .where(inArray(merchants.id, ids));
  return {
    categories: categoryIndex,
    merchants: new Map(
      merchantRows.map((m) => [
        m.id,
        { displayName: m.displayName, categoryId: m.categoryId, deleted: m.deletedAt !== null },
      ]),
    ),
  };
}

/** Categoria para a lista "Sem limite" (nome, grupo, cor e ícone). */
function categoryLabel(id: string, ctx: TargetContext): BudgetCategoryLabel {
  const cat = ctx.categories.get(id);
  const parent = cat?.parentId ? ctx.categories.get(cat.parentId) : undefined;
  return {
    id,
    label: cat?.name ?? 'Categoria removida',
    parentLabel: parent?.name ?? null,
    color: (cat?.color as CategoryColor | undefined) ?? null,
    icon: (cat?.icon as CategoryIcon | undefined) ?? null,
  };
}

function targetDto(row: BudgetRow, ctx: TargetContext): BudgetTarget {
  if (row.targetType === 'category') {
    const id = row.categoryId as string;
    const cat = ctx.categories.get(id);
    const parent = cat?.parentId ? ctx.categories.get(cat.parentId) : undefined;
    return {
      type: 'category',
      id,
      label: cat?.name ?? 'Categoria removida',
      parentLabel: parent?.name ?? null,
      color: (cat?.color as CategoryColor | undefined) ?? null,
      icon: (cat?.icon as CategoryIcon | undefined) ?? null,
      deleted: !cat || cat.deletedAt !== null,
    };
  }
  const id = row.merchantId as string;
  const m = ctx.merchants.get(id);
  const cat = m?.categoryId ? ctx.categories.get(m.categoryId) : undefined;
  return {
    type: 'merchant',
    id,
    label: m?.displayName ?? 'Entidade removida',
    parentLabel: null,
    color: (cat?.color as CategoryColor | undefined) ?? null,
    icon: (cat?.icon as CategoryIcon | undefined) ?? null,
    deleted: !m || m.deleted,
  };
}

export function toBudgetDto(row: BudgetRow, ctx: TargetContext): Budget {
  return {
    id: row.id,
    target: targetDto(row, ctx),
    amountCents: row.amountCents,
    fromMonth: row.monthFrom,
    toMonth: row.monthTo,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base' });

// ---------------------------------------------------------------------------------------------
// Leitura

export async function listBudgets(db: Db, q: ParsedListBudgets): Promise<{ items: Budget[] }> {
  let rows = await loadBudgetRows(db, q.targetType);
  if (q.month !== undefined) {
    const keep = new Set(resolveBudgets(rows.map(toBudgetLimit), q.month).map((l) => l.id));
    rows = rows.filter((r) => keep.has(r.id));
  }
  const ctx = await loadTargetContext(db, rows);
  const items = rows.map((r) => toBudgetDto(r, ctx));
  items.sort(
    (a, b) =>
      collator.compare(a.target.label, b.target.label) ||
      a.target.id.localeCompare(b.target.id) ||
      a.fromMonth.localeCompare(b.fromMonth),
  );
  return { items };
}

/** Dia usado no ritmo do mês: corrente = hoje; fechado = último dia; futuro = 0. */
function elapsedDays(month: string, today: string): number {
  const rel = compareMonths(month, monthOf(today));
  if (rel > 0) return 0;
  if (rel < 0) return daysInMonthOf(month);
  return Number(today.slice(8, 10));
}

const STATUS_RANK: Record<BudgetStatusKind, number> = {
  over: 0,
  attention: 1,
  ok: 2,
  achieved: 2,
  upcoming: 2,
};

/** Status das metas em vigor no mês (gasto do `summary` do mesmo mês). */
export function budgetStatusItems(
  rows: readonly BudgetRow[],
  month: string,
  summary: MonthlySummary,
  today: string,
): Array<{ row: BudgetRow; limit: BudgetLimit; item: Omit<BudgetStatusItem, 'target'> }> {
  const byId = new Map(rows.map((r) => [r.id, r]));
  return resolveBudgets(rows.map(toBudgetLimit), month).map((limit) => {
    const spent = budgetSpentBreakdown(summary, limit.target);
    const st = budgetStatus({
      limitCents: limit.amountCents,
      spentCents: spent.spentCents,
      month,
      today,
    });
    return {
      row: byId.get(limit.id) as BudgetRow,
      limit,
      item: {
        budgetId: limit.id,
        limitCents: limit.amountCents,
        spentCents: spent.spentCents,
        committedCents: spent.committedCents,
        newSpentCents: spent.newSpentCents,
        expectedCents: st.expectedCents,
        remainingCents: st.remainingCents,
        usedRatio: st.usedRatio,
        daysLeft: st.daysLeft,
        perDayCents: st.perDayCents,
        status: st.status,
        reason: st.reason,
      },
    };
  });
}

export async function budgetStatusReport(
  db: Db,
  month: string,
  today: string,
): Promise<BudgetStatus> {
  const rows = await loadBudgetRows(db);
  const summary = (await summarizeMonths(db, [month])).get(month) as MonthlySummary;
  const raw = budgetStatusItems(rows, month, summary, today);
  const ctx = await loadTargetContext(
    db,
    raw.map((r) => r.row),
  );
  const items: BudgetStatusItem[] = raw.map(({ row, item }) => ({
    ...item,
    target: targetDto(row, ctx),
  }));
  items.sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      b.usedRatio - a.usedRatio ||
      collator.compare(a.target.label, b.target.label),
  );
  const counts = { total: items.length, ok: 0, attention: 0, over: 0, achieved: 0, upcoming: 0 };
  for (const i of items) counts[i.status]++;
  const freeTotalCents = freeWithinBudgetsCents(
    raw.map(({ limit, item }) => ({ target: limit.target, remainingCents: item.remainingCents })),
    [...ctx.categories.values()].map((c) => ({ id: c.id, parentId: c.parentId })),
  );
  const uncapped = uncappedSpending(
    summary,
    raw.map((r) => r.limit),
  ).map((u) => ({ category: categoryLabel(u.categoryId, ctx), cents: u.cents, count: u.count }));
  return {
    month,
    today,
    dayOfMonth: elapsedDays(month, today),
    daysInMonth: daysInMonthOf(month),
    items,
    freeTotalCents,
    uncapped,
    uncategorizedCents: summary.uncategorized.cents,
    counts,
  };
}

// ---------------------------------------------------------------------------------------------
// Escrita

function invalidTarget(message: string, reason: string): ApiError {
  return new ApiError(422, PlanErrorCode.BUDGET_TARGET_INVALID, message, { reason });
}

/** Alvo existe, está vivo e (categoria) é de gasto. */
async function assertTarget(tx: Db, body: ParsedSetBudget): Promise<void> {
  if (body.target.type === 'category') {
    const index = await loadCategoryIndex(tx);
    const cat = index.get(body.target.categoryId);
    if (!cat) throw notFound('Categoria');
    if (cat.deletedAt !== null) throw invalidTarget('A categoria foi apagada.', 'deleted');
    if (cat.kind !== 'expense' && cat.kind !== 'fee') {
      throw invalidTarget(
        'Meta só vale para categoria de gasto (não receita, transferência ou movimento de dívida).',
        'kind',
      );
    }
    return;
  }
  const [m] = await tx
    .select({ deletedAt: merchants.deletedAt, mergedIntoId: merchants.mergedIntoId })
    .from(merchants)
    .where(eq(merchants.id, body.target.merchantId))
    .limit(1);
  if (!m) throw notFound('Entidade');
  if (m.deletedAt !== null) {
    throw invalidTarget(
      m.mergedIntoId === null
        ? 'A entidade foi apagada.'
        : 'A entidade foi fundida em outra; use a entidade de destino.',
      m.mergedIntoId === null ? 'deleted' : 'merged',
    );
  }
}

/**
 * Define o teto (ver `SetBudgetBodySchema`). "A partir de F": linha do alvo que atravessa F fecha
 * em F−1; as não pontuais que começam em F ou depois vão para soft delete; as pontuais (exceção de
 * um mês) ficam. "Só em F": substitui a linha de um mês só de F. Tudo numa operação (um undo).
 */
export async function setBudget(
  db: Db,
  caller: Caller,
  body: ParsedSetBudget,
  today: string,
): Promise<SetBudgetResult> {
  const fromMonth = body.fromMonth ?? monthOf(today);
  const { result, operationId } = await runMutation(
    db,
    caller,
    'budgets.set',
    body.dryRun,
    async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${BUDGETS_LOCK}))`);
      await assertTarget(tx, body);
      const targetWhere =
        body.target.type === 'category'
          ? eq(budgets.categoryId, body.target.categoryId)
          : eq(budgets.merchantId, body.target.merchantId);
      const existing = await tx
        .select()
        .from(budgets)
        .where(and(isNull(budgets.deletedAt), targetWhere))
        .orderBy(asc(budgets.monthFrom), asc(budgets.id))
        .for('update');

      const toReplace: string[] = [];
      const toClose: string[] = [];
      for (const r of existing) {
        if (body.onlyThisMonth) {
          if (r.monthFrom === fromMonth && r.monthTo === fromMonth) toReplace.push(r.id);
        } else if (r.monthFrom >= fromMonth) {
          // Exceção de um mês (pontual) que começa em F ou depois é preservada (ADR 0016).
          if (r.monthTo !== r.monthFrom) toReplace.push(r.id);
        } else if (r.monthTo === null || r.monthTo >= fromMonth) {
          toClose.push(r.id);
        }
      }

      const replaced =
        toReplace.length === 0
          ? []
          : await tx
              .update(budgets)
              .set({ deletedAt: sql`now()`, ...bump() })
              .where(inArray(budgets.id, toReplace))
              .returning();
      const closed =
        toClose.length === 0
          ? []
          : await tx
              .update(budgets)
              .set({ monthTo: shiftMonth(fromMonth, -1), ...bump() })
              .where(inArray(budgets.id, toClose))
              .returning();
      const [created] = await tx
        .insert(budgets)
        .values({
          id: newId(),
          targetType: body.target.type,
          categoryId: body.target.type === 'category' ? body.target.categoryId : null,
          merchantId: body.target.type === 'merchant' ? body.target.merchantId : null,
          amountCents: body.amountCents,
          monthFrom: fromMonth,
          monthTo: body.onlyThisMonth ? fromMonth : null,
          notes: body.notes,
        })
        .returning();
      const row = created as BudgetRow;
      const ctx = await loadTargetContext(tx, [row]);
      return {
        budget: toBudgetDto(row, ctx),
        closed: closed.map((r) => toBudgetDto(r, ctx)),
        replaced: replaced.map((r) => toBudgetDto(r, ctx)),
      };
    },
  );
  return { dryRun: body.dryRun, ...result, operationId };
}

/** Apaga a linha ou, com `fromMonth` depois do início dela, a encerra em `fromMonth − 1`. */
export async function deleteBudget(
  db: Db,
  caller: Caller,
  id: string,
  fromMonth: string | undefined,
): Promise<DeleteBudgetResult> {
  const { result, operationId } = await runMutation(
    db,
    caller,
    'budgets.delete',
    false,
    async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${BUDGETS_LOCK}))`);
      const [row] = await tx
        .select()
        .from(budgets)
        .where(and(eq(budgets.id, id), isNull(budgets.deletedAt)))
        .limit(1)
        .for('update');
      if (!row) throw notFound('Meta');

      let after: BudgetRow = row;
      let deleted: boolean;
      if (fromMonth === undefined || fromMonth <= row.monthFrom) {
        const [r] = await tx
          .update(budgets)
          .set({ deletedAt: sql`now()`, ...bump() })
          .where(eq(budgets.id, id))
          .returning();
        after = r as BudgetRow;
        deleted = true;
      } else {
        deleted = false;
        if (row.monthTo !== null && row.monthTo < fromMonth) {
          throw new ApiError(
            400,
            ErrorCode.BAD_REQUEST,
            `A meta já termina em ${row.monthTo}, antes de ${fromMonth}.`,
          );
        }
        const [r] = await tx
          .update(budgets)
          .set({ monthTo: shiftMonth(fromMonth, -1), ...bump() })
          .where(eq(budgets.id, id))
          .returning();
        after = r as BudgetRow;
      }
      const ctx = await loadTargetContext(tx, [after]);
      return { budget: toBudgetDto(after, ctx), deleted };
    },
  );
  return { ...result, operationId: operationId as string };
}
