import { ApiError, CategoryErrorCode } from '@yufin/contracts';
import type { Caller } from '../caller.ts';
import type { Db, Tx } from '../db/client.ts';
import { withOperation } from '../db/with-operation.ts';

class DryRunRollback<T> extends Error {
  readonly result: T;
  constructor(result: T) {
    super('dry run');
    this.result = result;
  }
}

/**
 * Mutação em `withOperation` com `dryRun`: no dryRun roda o mesmo caminho e desfaz a transação
 * (nada gravado, `operationId` nulo).
 */
export async function runMutation<T>(
  db: Db,
  caller: Caller,
  action: string,
  dryRun: boolean,
  fn: (tx: Tx, operationId: string) => Promise<T>,
): Promise<{ result: T; operationId: string | null }> {
  try {
    const { result, operationId } = await withOperation(db, caller, { action }, async (tx, id) => {
      const res = await fn(tx, id);
      if (dryRun) throw new DryRunRollback(res);
      return res;
    });
    return { result, operationId };
  } catch (err) {
    if (err instanceof DryRunRollback) return { result: err.result as T, operationId: null };
    throw err;
  }
}

/** Operação em massa: a quantidade real tem de bater com a esperada (senão nada é gravado). */
export function assertExpectedCount(expected: number | undefined, actual: number): void {
  if (expected === undefined || expected === actual) return;
  throw new ApiError(
    409,
    CategoryErrorCode.EXPECTED_COUNT_MISMATCH,
    `A operação alteraria ${actual} lançamentos, não ${expected}. Nada foi gravado.`,
    { expected, actual },
  );
}

/** Teto por chamada. */
export function assertBulkLimit(actual: number, max: number): void {
  if (actual <= max) return;
  throw new ApiError(
    422,
    CategoryErrorCode.BULK_LIMIT_EXCEEDED,
    `A operação alteraria ${actual} lançamentos; o máximo por chamada é ${max}. Restrinja o período.`,
    { max, actual },
  );
}

/** Código SQLSTATE do erro (Drizzle 0.45 embrulha em `cause`). */
export function pgCode(err: unknown): string | undefined {
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  const code = e?.cause?.code ?? e?.code;
  return typeof code === 'string' ? code : undefined;
}
