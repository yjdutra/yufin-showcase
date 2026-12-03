import {
  ApiError,
  type CategorizeTransactionsBodySchema,
  type CategorizeTransactionsResult,
  CategoryErrorCode,
  type Transaction,
} from '@yufin/contracts';
import { and, eq, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Caller } from '../caller.ts';
import type { Db } from '../db/client.ts';
import { newId } from '../db/ids.ts';
import {
  accounts,
  categoryRules,
  merchants,
  type TransactionRow,
  transactions,
} from '../db/schema/index.ts';
import { ErrorCode } from '../http/error-handler.ts';
import { statementKindColumn } from './account-kind.ts';
import { assertAssignable } from './categories.ts';
import { lockLedger, recategorize, writeCategories } from './categorization.ts';
import type { CategoryDomain, ResolvedCategory } from './category-domain.ts';
import { transactionDtos } from './ledger-read.ts';
import { runMutation } from './mutation.ts';
import { loadCategoryIndex } from './refs.ts';

type Body = z.output<typeof CategorizeTransactionsBodySchema>;

/**
 * `transactions.categorize` (uma operação, um undo):
 * - sem `remember`: categoria manual nos lançamentos pedidos;
 * - com `remember`: a categoria vira a padrão da entidade de cada lançamento (os não manuais da
 *   entidade acompanham); sem entidade, cria/atualiza uma regra `equals` sobre a chave normalizada
 *   (com o sinal do valor) e aplica nos parecidos sem categoria. Se a precedência não der ao
 *   lançamento pedido a categoria escolhida (ex.: IOF, que é encargo de sistema), ele fica manual.
 */
export async function categorizeTransactions(
  db: Db,
  caller: Caller,
  body: Body,
  domain: CategoryDomain,
): Promise<CategorizeTransactionsResult> {
  const order = body.items.flatMap((i) => i.transactionIds);
  const wanted = new Map<string, string | null>();
  for (const item of body.items)
    for (const id of item.transactionIds) wanted.set(id, item.categoryId);

  const { result, operationId } = await runMutation(
    db,
    caller,
    'transactions.categorize',
    body.dryRun,
    async (tx) => {
      await lockLedger(tx);
      const rows = await tx
        .select({ t: transactions, accountKind: statementKindColumn() })
        .from(transactions)
        .innerJoin(accounts, eq(accounts.id, transactions.accountId))
        .where(inArray(transactions.id, order))
        .for('update', { of: transactions });
      const byId = new Map(rows.map((r) => [r.t.id, r]));
      const missing = order.filter((id) => !byId.has(id));
      if (missing.length > 0) {
        throw new ApiError(404, ErrorCode.NOT_FOUND, 'Lançamento não encontrado.', {
          ids: missing,
        });
      }
      const invalid = rows.filter((r) => r.t.deletedAt !== null || r.t.kind !== 'regular');
      if (invalid.length > 0) {
        throw new ApiError(
          422,
          CategoryErrorCode.CATEGORIZE_INVALID,
          'Só lançamentos regulares e não apagados recebem categoria (transferência e movimento de dívida não).',
          { transactionIds: invalid.map((r) => r.t.id) },
        );
      }
      const index = await loadCategoryIndex(tx);
      for (const item of body.items) {
        if (item.categoryId !== null) assertAssignable(index, item.categoryId);
      }
      const before = new Map(rows.map((r) => [r.t.id, r.t.categoryId]));

      let merchantsUpdated = 0;
      let rulesUpserted = 0;
      let propagated = 0;

      if (!body.remember) {
        await writeCategories(
          tx,
          order.map((id) => ({ id, to: manual(wanted.get(id) ?? null) })),
        );
      } else {
        // 1. Os pedidos deixam de ser manuais: passam a seguir entidade/regra.
        await writeCategories(
          tx,
          order.map((id) => ({ id, to: { categoryId: null, source: null, ruleId: null } })),
        );

        // 2. Entidades (linha de encargo de sistema não decide a categoria da entidade).
        const merchantTarget = new Map<string, string | null>();
        const noMerchant: Array<{ row: TransactionRow; accountKind: string }> = [];
        for (const id of order) {
          const { t, accountKind } = byId.get(id) as (typeof rows)[number];
          const hint = domain.systemCategoryFor(t.descriptionRaw, accountKind);
          if (hint?.strength === 'strong') continue;
          const categoryId = wanted.get(id) ?? null;
          if (t.merchantId === null) {
            noMerchant.push({ row: t, accountKind });
            continue;
          }
          const prev = merchantTarget.get(t.merchantId);
          if (prev !== undefined && prev !== categoryId) {
            throw new ApiError(
              422,
              CategoryErrorCode.CATEGORIZE_INVALID,
              'Dois lançamentos da mesma entidade com categorias diferentes e remember: escolha uma.',
              { merchantId: t.merchantId, reason: 'merchant_conflict' },
            );
          }
          merchantTarget.set(t.merchantId, categoryId);
        }
        for (const [merchantId, categoryId] of merchantTarget) {
          const updated = await tx
            .update(merchants)
            .set({
              categoryId,
              version: sql`${merchants.version} + 1`,
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(merchants.id, merchantId),
                isNull(merchants.deletedAt),
                sql`${merchants.categoryId} is distinct from ${categoryId}`,
              ),
            )
            .returning({ id: merchants.id });
          merchantsUpdated += updated.length;
        }

        // 3. Sem entidade: regra `equals` sobre a chave, com o sinal do valor.
        const patterns: SQL[] = [];
        const seen = new Set<string>();
        for (const { row } of noMerchant) {
          const categoryId = wanted.get(row.id) ?? null;
          if (categoryId === null) continue;
          const pattern = domain.normalizeRulePattern(row.descriptionNorm);
          if (pattern.length < 2 || pattern.length > 120) continue;
          const sign = row.amountCents < 0 ? 'negative' : 'positive';
          const key = `${pattern}|${sign}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const [found] = await tx
            .select({ id: categoryRules.id, categoryId: categoryRules.categoryId })
            .from(categoryRules)
            .where(
              and(
                isNull(categoryRules.deletedAt),
                eq(categoryRules.matchType, 'equals'),
                eq(categoryRules.pattern, pattern),
                eq(categoryRules.sign, sign),
                isNull(categoryRules.accountKind),
              ),
            )
            .for('update');
          if (found) {
            if (found.categoryId !== categoryId) {
              await tx
                .update(categoryRules)
                .set({
                  categoryId,
                  version: sql`${categoryRules.version} + 1`,
                  updatedAt: sql`now()`,
                })
                .where(eq(categoryRules.id, found.id));
              rulesUpserted++;
            }
          } else {
            await tx.insert(categoryRules).values({
              id: newId(),
              categoryId,
              matchType: 'equals',
              pattern,
              sign,
              priority: 100,
            });
            rulesUpserted++;
          }
          patterns.push(
            and(
              eq(transactions.descriptionNorm, pattern),
              sign === 'negative'
                ? sql`${transactions.amountCents} < 0`
                : sql`${transactions.amountCents} > 0`,
            ) as SQL,
          );
        }

        // 4. Recalcula pedidos, lançamentos das entidades tocadas e parecidos sem categoria.
        const scope: SQL[] = [inArray(transactions.id, order)];
        if (merchantTarget.size > 0) {
          scope.push(inArray(transactions.merchantId, [...merchantTarget.keys()]));
        }
        if (patterns.length > 0) {
          scope.push(
            and(
              isNull(transactions.categoryId),
              eq(transactions.kind, 'regular'),
              or(...patterns),
            ) as SQL,
          );
        }
        const changes = await recategorize(tx, or(...scope), domain);
        const requested = new Set(order);
        propagated = changes.filter((c) => !requested.has(c.id)).length;

        // 5. Pedido que não ficou com a categoria escolhida vira manual.
        const finals = await tx
          .select({ id: transactions.id, categoryId: transactions.categoryId })
          .from(transactions)
          .where(inArray(transactions.id, order));
        await writeCategories(
          tx,
          finals
            .filter((f) => f.categoryId !== (wanted.get(f.id) ?? null))
            .map((f) => ({ id: f.id, to: manual(wanted.get(f.id) ?? null) })),
        );
      }

      const after = await tx.select().from(transactions).where(inArray(transactions.id, order));
      const afterById = new Map(after.map((r) => [r.id, r]));
      const ordered = order.map((id) => afterById.get(id) as TransactionRow);
      const dtos: Transaction[] = await transactionDtos(tx, ordered);
      return {
        transactions: dtos,
        changed: ordered.filter((r) => r.categoryId !== (before.get(r.id) ?? null)).length,
        propagated,
        merchantsUpdated,
        rulesUpserted,
      };
    },
  );
  return { dryRun: body.dryRun, ...result, operationId };
}

function manual(categoryId: string | null): ResolvedCategory {
  return categoryId === null
    ? { categoryId: null, source: null, ruleId: null }
    : { categoryId, source: 'manual', ruleId: null };
}
