import {
  ApiError,
  LedgerErrorCode,
  type Transaction,
  type TransactionMutationResult,
  type TransferResult,
  type UpdateAccountBody,
  type UpdateAccountResult,
  type UpdateTransactionBody,
} from '@yufin/contracts';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Caller } from '../caller.ts';
import type { Db } from '../db/client.ts';
import { newId } from '../db/ids.ts';
import { accounts, type TransactionRow, transactions } from '../db/schema/index.ts';
import { withOperation } from '../db/with-operation.ts';
import { ErrorCode } from '../http/error-handler.ts';
import { recategorize } from './categorization.ts';
import { categoryDomain } from './category-domain.ts';
import { listAccounts, notFound, transactionDtos } from './ledger-read.ts';

/**
 * Mutações pontuais do livro-razão. Toda escrita roda em `withOperation` (auditoria por trigger e
 * undo genérico); linhas tocadas são travadas com `FOR UPDATE`; `version` sobe a cada UPDATE.
 */

const bumpTx = () => ({
  version: sql`${transactions.version} + 1`,
  updatedAt: sql`now()`,
});

export async function updateAccount(
  db: Db,
  caller: Caller,
  id: string,
  body: UpdateAccountBody,
  today: string,
): Promise<UpdateAccountResult> {
  const { result, operationId } = await withOperation(
    db,
    caller,
    { action: 'accounts.update' },
    async (tx) => {
      const [row] = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, id), isNull(accounts.deletedAt)))
        .for('update');
      if (!row) throw notFound('Conta');

      const cardFields =
        body.cycleStrategy !== undefined ||
        body.dueDay !== undefined ||
        body.closingOffsetDays !== undefined ||
        body.creditLimitCents !== undefined;
      if (row.kind !== 'credit_card' && cardFields) {
        throw new ApiError(
          400,
          ErrorCode.BAD_REQUEST,
          'Ciclo, vencimento e limite só se aplicam a cartão.',
        );
      }
      const strategy = body.cycleStrategy ?? row.cycleStrategy;
      const cycleDays =
        body.closingOffsetDays === undefined ? row.cycleDays : body.closingOffsetDays;
      if (strategy === 'dueMinusDays' && cycleDays === null) {
        throw new ApiError(
          400,
          ErrorCode.BAD_REQUEST,
          'A estratégia dueMinusDays exige closingOffsetDays.',
        );
      }

      if (body.isPrimary === true && !row.isPrimary) {
        await tx
          .update(accounts)
          .set({ isPrimary: false, version: sql`${accounts.version} + 1`, updatedAt: sql`now()` })
          .where(
            and(
              eq(accounts.kind, row.kind),
              eq(accounts.isPrimary, true),
              ne(accounts.id, id),
              isNull(accounts.deletedAt),
            ),
          );
      }

      await tx
        .update(accounts)
        .set({
          ...(body.name === undefined ? {} : { name: body.name }),
          ...(body.isPrimary === undefined ? {} : { isPrimary: true }),
          ...(body.cycleStrategy === undefined ? {} : { cycleStrategy: body.cycleStrategy }),
          ...(body.dueDay === undefined ? {} : { dueDay: body.dueDay }),
          ...(body.closingOffsetDays === undefined ? {} : { cycleDays: body.closingOffsetDays }),
          ...(body.creditLimitCents === undefined
            ? {}
            : { creditLimitCents: body.creditLimitCents }),
          version: sql`${accounts.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(eq(accounts.id, id));

      const [account] = await listAccounts(tx, today, id);
      if (!account) throw notFound('Conta');
      return account;
    },
  );
  return { account: result, operationId };
}

async function lockLiveTransaction(db: Db, id: string): Promise<TransactionRow> {
  const [row] = await db
    .select()
    .from(transactions)
    .where(and(eq(transactions.id, id), isNull(transactions.deletedAt)))
    .for('update');
  if (!row) throw notFound('Lançamento');
  return row;
}

async function reload(db: Db, id: string): Promise<TransactionRow> {
  const [row] = await db.select().from(transactions).where(eq(transactions.id, id));
  if (!row) throw notFound('Lançamento');
  return row;
}

export async function updateTransaction(
  db: Db,
  caller: Caller,
  id: string,
  body: UpdateTransactionBody,
): Promise<TransactionMutationResult> {
  const { result, operationId } = await withOperation(
    db,
    caller,
    { action: 'transactions.update' },
    async (tx) => {
      const row = await lockLiveTransaction(tx, id);
      if (body.kind !== undefined && row.transferId !== null) {
        throw new ApiError(
          409,
          LedgerErrorCode.TRANSFER_LINKED,
          'Lançamento pareado como transferência: desfaça o par antes (transfers.unlink).',
        );
      }
      await tx
        .update(transactions)
        .set({
          ...(body.notes === undefined ? {} : { notes: body.notes === '' ? null : body.notes }),
          ...(body.kind === undefined ? {} : { kind: body.kind }),
          ...bumpTx(),
        })
        .where(eq(transactions.id, id));
      // Só `regular` recebe categoria de entidade/regra.
      if (body.kind !== undefined) await recategorize(tx, eq(transactions.id, id), categoryDomain);
      return reload(tx, id);
    },
  );
  const [transaction] = await transactionDtos(db, [result]);
  return { transaction: transaction as Transaction, operationId };
}

/**
 * Soft delete com `deleted_reason = 'user'` (não volta em reimportação; ADR 0013). Perna de
 * transferência: a outra perna fica solta (`kind = 'transfer'`, `transfer_id` nulo).
 */
export async function deleteTransaction(
  db: Db,
  caller: Caller,
  id: string,
): Promise<TransactionMutationResult> {
  const { result, operationId } = await withOperation(
    db,
    caller,
    { action: 'transactions.delete' },
    async (tx) => {
      const row = await lockLiveTransaction(tx, id);
      if (row.transferId !== null) {
        await tx
          .update(transactions)
          .set({ transferId: null, ...bumpTx() })
          .where(and(eq(transactions.transferId, row.transferId), ne(transactions.id, id)));
      }
      await tx
        .update(transactions)
        .set({
          deletedAt: sql`now()`,
          deletedReason: 'user',
          transferId: null,
          ...bumpTx(),
        })
        .where(eq(transactions.id, id));
      return reload(tx, id);
    },
  );
  const [transaction] = await transactionDtos(db, [result]);
  return { transaction: transaction as Transaction, operationId };
}

export async function linkTransfer(
  db: Db,
  caller: Caller,
  legIds: readonly [string, string],
): Promise<TransferResult> {
  const { result, operationId } = await withOperation(
    db,
    caller,
    { action: 'transfers.link' },
    async (tx) => {
      const rows = await tx
        .select()
        .from(transactions)
        .where(and(inArray(transactions.id, [...legIds]), isNull(transactions.deletedAt)))
        .orderBy(asc(transactions.id))
        .for('update');
      const a = rows.find((r) => r.id === legIds[0]);
      const b = rows.find((r) => r.id === legIds[1]);
      if (!a || !b) throw notFound('Lançamento');
      if (a.transferId !== null || b.transferId !== null) {
        throw new ApiError(
          409,
          LedgerErrorCode.TRANSFER_LINKED,
          'Uma das pernas já está pareada: desfaça o par antes.',
        );
      }
      if (a.accountId === b.accountId || Math.sign(a.amountCents) * Math.sign(b.amountCents) >= 0) {
        throw new ApiError(
          422,
          LedgerErrorCode.TRANSFER_INVALID,
          'As pernas precisam ser de contas diferentes e ter sinais opostos.',
        );
      }
      const transferId = newId();
      await tx
        .update(transactions)
        .set({ kind: 'transfer', transferId, ...bumpTx() })
        .where(inArray(transactions.id, [a.id, b.id]));
      await recategorize(tx, inArray(transactions.id, [a.id, b.id]), categoryDomain);
      return {
        transferId,
        legs: [await reload(tx, a.id), await reload(tx, b.id)] as const,
      };
    },
  );
  return {
    transferId: result.transferId,
    legs: (await transactionDtos(db, result.legs)) as [Transaction, Transaction],
    operationId,
  };
}

/** Desfaz o par: as duas pernas voltam a `regular`. */
export async function unlinkTransfer(
  db: Db,
  caller: Caller,
  transferId: string,
): Promise<TransferResult> {
  const { result, operationId } = await withOperation(
    db,
    caller,
    { action: 'transfers.unlink' },
    async (tx) => {
      const rows = await tx
        .select()
        .from(transactions)
        .where(and(eq(transactions.transferId, transferId), isNull(transactions.deletedAt)))
        .orderBy(asc(transactions.date), asc(transactions.id))
        .for('update');
      if (rows.length === 0) throw notFound('Transferência');
      if (rows.length !== 2) {
        throw new ApiError(
          409,
          LedgerErrorCode.CONFLICT,
          `Transferência inconsistente (${rows.length} pernas).`,
        );
      }
      const ids = rows.map((r) => r.id);
      await tx
        .update(transactions)
        .set({ kind: 'regular', transferId: null, ...bumpTx() })
        .where(inArray(transactions.id, ids));
      await recategorize(tx, inArray(transactions.id, ids), categoryDomain);
      return [await reload(tx, ids[0] as string), await reload(tx, ids[1] as string)] as const;
    },
  );
  return {
    transferId,
    legs: (await transactionDtos(db, result)) as [Transaction, Transaction],
    operationId,
  };
}
