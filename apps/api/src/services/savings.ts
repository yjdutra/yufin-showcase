import {
  ApiError,
  PlanErrorCode,
  type SavingsGoalList,
  type SavingsGoalWithProgress,
  type SavingsProgress,
  type SetAccountBalanceBodySchema,
  type SetAccountBalanceResult,
  type SetSavingsGoalBodySchema,
  type SetSavingsGoalResult,
} from '@yufin/contracts';
import { reserveFlowCents, type SavingsFlow, savingsProgress } from '@yufin/domain';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Caller } from '../caller.ts';
import type { Db } from '../db/client.ts';
import { newId } from '../db/ids.ts';
import {
  type AccountRow,
  accounts,
  type BalanceSnapshotRow,
  balanceSnapshots,
  type SavingsGoalRow,
  savingsGoals,
  transactions,
} from '../db/schema/index.ts';
import { ErrorCode } from '../http/error-handler.ts';
import { snapshotPrecedence } from './balance-snapshots.ts';
import { listAccounts, notFound } from './ledger-read.ts';
import { runMutation } from './mutation.ts';

/**
 * Caixinha (conta `savings`) e meta de guardar (Etapa 04, ADR 0016). Saldo, marcos e previsão vêm
 * do domínio (`savingsProgress`); os fluxos são as linhas `reserve` da conta corrente.
 */

export type ParsedSetSavingsGoal = z.output<typeof SetSavingsGoalBodySchema>;
export type ParsedSetAccountBalance = z.output<typeof SetAccountBalanceBodySchema>;

/**
 * Aplicações e resgates da Caixinha: lançamentos vivos `lineClass = 'reserve'` da conta corrente,
 * no sinal da Caixinha (guardou > 0).
 */
export async function loadReserveFlows(db: Db): Promise<SavingsFlow[]> {
  const rows = await db
    .select({ date: transactions.date, amountCents: transactions.amountCents })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        isNull(transactions.deletedAt),
        isNull(accounts.deletedAt),
        eq(accounts.kind, 'checking'),
        eq(transactions.lineClass, 'reserve'),
      ),
    )
    .orderBy(asc(transactions.date), asc(transactions.id));
  return rows.map((r) => ({ date: r.date, cents: reserveFlowCents(r.amountCents) }));
}

/** Snapshot vigente da conta (maior data; mesma data: pluggy > ofx > manual; ver `balance-snapshots.ts`). */
async function latestSnapshot(db: Db, accountId: string): Promise<BalanceSnapshotRow | null> {
  const [row] = await db
    .select()
    .from(balanceSnapshots)
    .where(and(eq(balanceSnapshots.accountId, accountId), isNull(balanceSnapshots.deletedAt)))
    .orderBy(...snapshotPrecedence())
    .limit(1);
  return row ?? null;
}

function progressDto(
  goal: SavingsGoalRow,
  snapshot: BalanceSnapshotRow | null,
  flows: readonly SavingsFlow[],
  today: string,
): SavingsProgress {
  const p = savingsProgress({
    snapshot: snapshot ? { date: snapshot.asOf, cents: snapshot.balanceCents } : null,
    flows,
    targetCents: goal.targetCents,
    milestones: goal.milestones,
    today,
  });
  const next = p.next
    ? {
        cents: p.next.cents,
        label: p.next.label,
        remainingCents: p.next.missingCents,
        etaMonth: p.next.etaMonth,
      }
    : p.missingCents > 0
      ? {
          cents: goal.targetCents,
          label: goal.name,
          remainingCents: p.missingCents,
          // marcos acabaram: o próximo é a própria meta, com a previsão dela
          etaMonth: p.etaMonth,
        }
      : null;
  return {
    balanceCents: p.balanceCents,
    ratio: p.ratio,
    reached: p.missingCents === 0,
    missingCents: p.missingCents,
    reachedMilestones: p.reached,
    next,
    monthlyAverageCents: p.monthlyAverageCents,
    etaMonth: p.etaMonth,
    snapshot: snapshot
      ? { date: snapshot.asOf, cents: snapshot.balanceCents, source: snapshot.source }
      : null,
    flowsSinceSnapshotCents: p.balanceCents - (snapshot?.balanceCents ?? 0),
    explanation: p.explanation,
  };
}

async function goalWithProgress(
  db: Db,
  goal: SavingsGoalRow,
  accountName: string,
  flows: readonly SavingsFlow[],
  today: string,
): Promise<SavingsGoalWithProgress> {
  const snapshot = await latestSnapshot(db, goal.accountId);
  return {
    goal: {
      id: goal.id,
      name: goal.name,
      accountId: goal.accountId,
      targetCents: goal.targetCents,
      targetDate: goal.targetDate,
      milestones: goal.milestones.map((m) => ({ cents: m.cents, label: m.label })),
      createdAt: goal.createdAt.toISOString(),
      updatedAt: goal.updatedAt.toISOString(),
    },
    accountName,
    progress: progressDto(goal, snapshot, flows, today),
  };
}

export async function listSavingsGoals(db: Db, today: string): Promise<SavingsGoalList> {
  const rows = await db
    .select({ goal: savingsGoals, accountName: accounts.name })
    .from(savingsGoals)
    .innerJoin(accounts, eq(accounts.id, savingsGoals.accountId))
    .where(and(isNull(savingsGoals.deletedAt), isNull(accounts.deletedAt)))
    .orderBy(asc(savingsGoals.createdAt), asc(savingsGoals.id));
  const flows = rows.length === 0 ? [] : await loadReserveFlows(db);
  const items: SavingsGoalWithProgress[] = [];
  for (const r of rows) items.push(await goalWithProgress(db, r.goal, r.accountName, flows, today));
  return { today, items };
}

/** Conta `savings` informada, ou a única que existe. */
async function resolveSavingsAccount(tx: Db, accountId: string | undefined): Promise<AccountRow> {
  if (accountId !== undefined) {
    const [row] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), isNull(accounts.deletedAt)))
      .limit(1);
    if (!row) throw notFound('Conta');
    if (row.kind !== 'savings') {
      throw new ApiError(
        422,
        PlanErrorCode.SAVINGS_ACCOUNT_REQUIRED,
        'A meta de guardar precisa de uma conta do tipo savings (Caixinha).',
      );
    }
    return row;
  }
  const rows = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.kind, 'savings'), isNull(accounts.deletedAt)));
  if (rows.length > 1) {
    throw new ApiError(
      422,
      PlanErrorCode.SAVINGS_ACCOUNT_AMBIGUOUS,
      'Há mais de uma conta savings: informe accountId.',
      { accountIds: rows.map((r) => r.id) },
    );
  }
  if (!rows[0]) {
    throw new ApiError(422, PlanErrorCode.SAVINGS_ACCOUNT_REQUIRED, 'Não há conta savings.');
  }
  return rows[0];
}

/** Cria ou substitui a meta da conta `savings` (uma meta viva por conta). */
export async function setSavingsGoal(
  db: Db,
  caller: Caller,
  body: ParsedSetSavingsGoal,
  today: string,
): Promise<SetSavingsGoalResult> {
  const milestones = [...body.milestones]
    .sort((a, b) => a.cents - b.cents)
    .map((m) => ({ cents: m.cents, label: m.label }));
  const { result, operationId } = await runMutation(
    db,
    caller,
    'savingsGoals.set',
    body.dryRun,
    async (tx) => {
      const account = await resolveSavingsAccount(tx, body.accountId);
      const [current] = await tx
        .select()
        .from(savingsGoals)
        .where(and(eq(savingsGoals.accountId, account.id), isNull(savingsGoals.deletedAt)))
        .limit(1)
        .for('update');
      const values = {
        name: body.name,
        targetCents: body.targetCents,
        targetDate: body.targetDate,
        milestones,
      };
      const [row] = current
        ? await tx
            .update(savingsGoals)
            .set({
              ...values,
              version: sql`${savingsGoals.version} + 1`,
              updatedAt: sql`now()`,
            })
            .where(eq(savingsGoals.id, current.id))
            .returning()
        : await tx
            .insert(savingsGoals)
            .values({ id: newId(), accountId: account.id, ...values })
            .returning();
      const flows = await loadReserveFlows(tx);
      return {
        item: await goalWithProgress(tx, row as SavingsGoalRow, account.name, flows, today),
        created: !current,
      };
    },
  );
  return { dryRun: body.dryRun, ...result, operationId };
}

/**
 * Snapshot manual de saldo. A UNIQUE `(conta, data, origem)` não filtra `deleted_at`: um snapshot
 * apagado por undo no mesmo dia é revivido com o valor novo.
 */
export async function setAccountBalance(
  db: Db,
  caller: Caller,
  accountId: string,
  body: ParsedSetAccountBalance,
  today: string,
): Promise<SetAccountBalanceResult> {
  const asOf = body.asOf ?? today;
  if (asOf > today) {
    throw new ApiError(400, ErrorCode.BAD_REQUEST, 'A data do saldo não pode ser futura.');
  }
  const { result, operationId } = await runMutation(
    db,
    caller,
    'accounts.setBalance',
    body.dryRun,
    async (tx) => {
      const [account] = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, accountId), isNull(accounts.deletedAt)))
        .limit(1);
      if (!account) throw notFound('Conta');
      if (account.kind === 'credit_card') {
        throw new ApiError(
          422,
          PlanErrorCode.BALANCE_ACCOUNT_INVALID,
          'Saldo manual não vale para cartão (o saldo do cartão é a fatura).',
        );
      }
      const [existing] = await tx
        .select()
        .from(balanceSnapshots)
        .where(
          and(
            eq(balanceSnapshots.accountId, accountId),
            eq(balanceSnapshots.asOf, asOf),
            eq(balanceSnapshots.source, 'manual'),
          ),
        )
        .limit(1)
        .for('update');
      if (existing) {
        await tx
          .update(balanceSnapshots)
          .set({
            balanceCents: body.cents,
            deletedAt: null,
            version: sql`${balanceSnapshots.version} + 1`,
            updatedAt: sql`now()`,
          })
          .where(eq(balanceSnapshots.id, existing.id));
      } else {
        await tx.insert(balanceSnapshots).values({
          id: newId(),
          accountId,
          asOf,
          balanceCents: body.cents,
          source: 'manual',
        });
      }
      const [dto] = await listAccounts(tx, today, accountId);
      if (!dto) throw notFound('Conta');
      return { account: dto, replaced: existing !== undefined && existing.deletedAt === null };
    },
  );
  return { dryRun: body.dryRun, ...result, operationId };
}
