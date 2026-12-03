import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import type { Caller } from '../caller.ts';
import type { Db } from '../db/client.ts';
import { accounts, transactions } from '../db/schema/index.ts';
import { statementKindColumn } from './account-kind.ts';
import { linkMerchants, lockLedger, recategorize } from './categorization.ts';
import type { CategoryDomain } from './category-domain.ts';
import { runMutation } from './mutation.ts';

/** Quem roda o backfill no boot. */
export const BACKFILL_CALLER: Caller = { channel: 'system', actor: 'boot' };

export interface BackfillResult {
  merchantsCreated: number;
  linked: number;
  recategorized: number;
  operationId: string | null;
}

/**
 * Liga às entidades e categoriza os lançamentos vivos que ainda não têm entidade ou categoria (os
 * importados antes da migration 0006). Simula primeiro e só abre uma operação (`system`,
 * `merchants.backfill`, com undo) se houver o que mudar; sem pendência, não grava nada.
 */
export async function backfillCategorization(
  db: Db,
  domain: CategoryDomain,
  caller: Caller = BACKFILL_CALLER,
): Promise<BackfillResult | null> {
  const run = (dryRun: boolean) =>
    runMutation(db, caller, 'merchants.backfill', dryRun, async (tx) => {
      await lockLedger(tx);
      const rows = await tx
        .select({
          id: transactions.id,
          descriptionRaw: transactions.descriptionRaw,
          merchantId: transactions.merchantId,
          accountKind: statementKindColumn(),
        })
        .from(transactions)
        .innerJoin(accounts, eq(accounts.id, transactions.accountId))
        .where(
          and(
            isNull(transactions.deletedAt),
            or(isNull(transactions.merchantId), isNull(transactions.categoryId)),
          ),
        );
      if (rows.length === 0) return { merchantsCreated: 0, linked: 0, recategorized: 0 };
      const linked = await linkMerchants(
        tx,
        rows.filter((r) => r.merchantId === null),
        domain,
      );
      let recategorized = 0;
      const ids = rows.map((r) => r.id);
      for (let i = 0; i < ids.length; i += 500) {
        const changes = await recategorize(
          tx,
          inArray(transactions.id, ids.slice(i, i + 500)),
          domain,
        );
        recategorized += changes.length;
      }
      return {
        merchantsCreated: linked.created,
        linked: linked.changedIds.length,
        recategorized,
      };
    });

  const preview = await run(true);
  const p = preview.result;
  if (p.merchantsCreated + p.linked + p.recategorized === 0) return null;
  const { result, operationId } = await run(false);
  return { ...result, operationId };
}
