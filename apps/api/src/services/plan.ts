import {
  ApiError,
  type GetPlanResult,
  LedgerErrorCode,
  type Plan,
  type PlanHistory,
  type UpdatePlanBodySchema,
  type UpdatePlanResult,
} from '@yufin/contracts';
import { compareMonths, lastMonths, type MonthlySummary, monthOf } from '@yufin/domain';
import { eq, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Caller } from '../caller.ts';
import type { Db } from '../db/client.ts';
import { newId } from '../db/ids.ts';
import { type PlanRow, plans } from '../db/schema/index.ts';
import { budgetStatusItems, loadBudgetRows } from './budgets.ts';
import { pgCode, runMutation } from './mutation.ts';
import { monthRange, pixCreditCostReport, summarizeMonths } from './reports.ts';
import { loadReserveFlows } from './savings.ts';

/**
 * Plano financeiro (Etapa 04, ADR 0016): uma linha viva, substituída inteira pelo Claude. O
 * histórico de versões fica no `audit_log`.
 */

export type ParsedUpdatePlan = z.output<typeof UpdatePlanBodySchema>;

function toPlanDto(row: PlanRow): Plan {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    startedOn: row.startedOn,
    rules: [...row.rules],
    phases: row.phases.map((p) => ({
      title: p.title,
      description: p.description,
      status: p.status,
    })),
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getPlan(db: Db): Promise<GetPlanResult> {
  const [row] = await db.select().from(plans).where(isNull(plans.deletedAt)).limit(1);
  return { plan: row ? toPlanDto(row) : null };
}

export async function updatePlan(
  db: Db,
  caller: Caller,
  body: ParsedUpdatePlan,
): Promise<UpdatePlanResult> {
  const values = {
    title: body.title,
    summary: body.summary,
    startedOn: body.startedOn,
    rules: body.rules,
    phases: body.phases.map((p) => ({
      title: p.title,
      description: p.description,
      status: p.status,
    })),
    notes: body.notes,
  };
  try {
    const { result, operationId } = await runMutation(
      db,
      caller,
      'plan.update',
      body.dryRun,
      async (tx) => {
        const [current] = await tx
          .select()
          .from(plans)
          .where(isNull(plans.deletedAt))
          .limit(1)
          .for('update');
        const [row] = current
          ? await tx
              .update(plans)
              .set({ ...values, version: sql`${plans.version} + 1`, updatedAt: sql`now()` })
              .where(eq(plans.id, current.id))
              .returning()
          : await tx
              .insert(plans)
              .values({ id: newId(), ...values })
              .returning();
        return { plan: toPlanDto(row as PlanRow), created: !current };
      },
    );
    return { dryRun: body.dryRun, ...result, operationId };
  } catch (err) {
    // Dois "criar plano" simultâneos: o índice de linha viva única recusa o segundo.
    if (pgCode(err) === '23505') {
      throw new ApiError(
        409,
        LedgerErrorCode.CONFLICT,
        'O plano foi criado por outra operação agora; tente de novo.',
      );
    }
    throw err;
  }
}

/**
 * Histórico mês a mês: gastos e sobra (`monthlySummary`), guardado na Caixinha (fluxos `reserve`),
 * custo do Pix no crédito (competência do Pix enviado) e metas atingidas/estouradas com os tetos
 * vivos de hoje.
 */
export async function planHistory(
  db: Db,
  until: string,
  count: number,
  today: string,
): Promise<PlanHistory> {
  const months = lastMonths(until, count);
  const summaries = await summarizeMonths(db, months);
  const budgetRows = await loadBudgetRows(db);
  const flows = await loadReserveFlows(db);
  const range = {
    from: monthRange(months[0] as string).from,
    to: monthRange(months.at(-1) as string).to,
  };
  const pix = await pixCreditCostReport(db, range);

  const saved = new Map<string, number>();
  for (const f of flows) {
    const m = monthOf(f.date);
    saved.set(m, (saved.get(m) ?? 0) + f.cents);
  }
  const pixCost = new Map<string, number>();
  for (const i of pix.items) {
    const m = monthOf(i.date);
    pixCost.set(m, (pixCost.get(m) ?? 0) + i.costCents);
  }

  const current = monthOf(today);
  return {
    months: months.map((month) => {
      const s = summaries.get(month) as MonthlySummary;
      const rel = compareMonths(month, current);
      const statuses = budgetStatusItems(budgetRows, month, s, today).map((b) => b.item.status);
      return {
        month,
        closed: rel < 0,
        expensesCents: s.expensesCents,
        incomeCents: s.incomeCents,
        netCents: s.resultCents,
        savedCents: saved.get(month) ?? 0,
        pixCreditCostCents: pixCost.get(month) ?? 0,
        budgets: {
          total: statuses.length,
          achieved: statuses.filter((st) => st === 'achieved').length,
          over: statuses.filter((st) => st === 'over').length,
        },
      };
    }),
  };
}
