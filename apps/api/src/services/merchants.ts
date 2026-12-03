import {
  ApiError,
  type BulkUpdateMerchantsBodySchema,
  type BulkUpdateMerchantsResult,
  CategoryErrorCode,
  type ListMerchantsQuerySchema,
  type Merchant,
  type MerchantMutationResult,
  type MerchantPage,
  type MergeMerchantsBodySchema,
  type MergeMerchantsResult,
  type UpdateMerchantBodySchema,
} from '@yufin/contracts';
import { and, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Caller } from '../caller.ts';
import type { Db } from '../db/client.ts';
import { type MerchantRow, merchantAliases, merchants, transactions } from '../db/schema/index.ts';
import { ErrorCode } from '../http/error-handler.ts';
import { assertAssignable } from './categories.ts';
import { lockLedger, recategorize } from './categorization.ts';
import type { CategoryDomain } from './category-domain.ts';
import { decodeCursor, encodeCursor, escapeLike } from './cursor.ts';
import { notFound } from './ledger-read.ts';
import { runMutation } from './mutation.ts';
import { type CategoryIndex, categoryRef, loadCategoryIndex } from './refs.ts';

/** Entidades (estabelecimento, pessoa, órgão) com apelido e categoria padrão (Marco B). */

type ListQuery = z.output<typeof ListMerchantsQuerySchema>;
type UpdateBody = z.output<typeof UpdateMerchantBodySchema>;
type BulkBody = z.output<typeof BulkUpdateMerchantsBodySchema>;
type MergeBody = z.output<typeof MergeMerchantsBodySchema>;
type Patch = Omit<UpdateBody, never>;

const bumpMerchant = () => ({ version: sql`${merchants.version} + 1`, updatedAt: sql`now()` });

interface Stats {
  count: number;
  totalCents: number;
  uncategorizedCount: number;
  firstDate: string | null;
  lastDate: string | null;
  sample: string | null;
}

/** Agregados dos lançamentos vivos por entidade (opcionalmente num período). */
function statsJoin(from?: string, to?: string): SQL {
  const period = sql.join(
    [
      from === undefined ? sql`true` : sql`${transactions.date} >= ${from}`,
      to === undefined ? sql`true` : sql`${transactions.date} <= ${to}`,
    ],
    sql` and `,
  );
  return sql`${transactions.merchantId} = ${merchants.id} and ${transactions.deletedAt} is null and ${period}`;
}

const statsColumns = {
  count: sql<number>`count(${transactions.id})::int`.mapWith(Number),
  totalCents:
    sql<string>`coalesce(sum(${transactions.amountCents}) filter (where ${transactions.kind} = 'regular'), 0)::text`.mapWith(
      Number,
    ),
  uncategorizedCount:
    sql<number>`(count(${transactions.id}) filter (where ${transactions.kind} = 'regular' and ${transactions.categoryId} is null))::int`.mapWith(
      Number,
    ),
  firstDate: sql<string | null>`min(${transactions.date})::text`,
  lastDate: sql<string | null>`max(${transactions.date})::text`,
  sample: sql<
    string | null
  >`(array_agg(${transactions.descriptionRaw} order by ${transactions.date} desc, ${transactions.id} desc))[1]`,
};

async function aliasesOf(db: Db, ids: readonly string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (ids.length === 0) return out;
  const rows = await db
    .select({ merchantId: merchantAliases.merchantId, key: merchantAliases.key })
    .from(merchantAliases)
    .where(and(inArray(merchantAliases.merchantId, [...ids]), isNull(merchantAliases.deletedAt)))
    .orderBy(merchantAliases.key);
  for (const r of rows) {
    const list = out.get(r.merchantId) ?? [];
    list.push(r.key);
    out.set(r.merchantId, list);
  }
  return out;
}

function toMerchantDto(
  row: MerchantRow,
  stats: Stats,
  aliases: string[],
  index: CategoryIndex,
): Merchant {
  return {
    id: row.id,
    displayName: row.displayName,
    kind: row.kind,
    category: categoryRef(index, row.categoryId),
    notes: row.notes,
    isEssential: row.isEssential,
    aliases,
    sampleDescription: stats.sample,
    count: stats.count,
    totalCents: stats.totalCents,
    uncategorizedCount: stats.uncategorizedCount,
    firstDate: stats.firstDate,
    lastDate: stats.lastDate,
    mergedIntoId: row.mergedIntoId,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function merchantDtos(db: Db, ids: readonly string[]): Promise<Map<string, Merchant>> {
  const out = new Map<string, Merchant>();
  if (ids.length === 0) return out;
  const rows = await db
    .select({ m: merchants, ...statsColumns })
    .from(merchants)
    .leftJoin(transactions, statsJoin())
    .where(inArray(merchants.id, [...ids]))
    .groupBy(merchants.id);
  const aliases = await aliasesOf(db, ids);
  const index = await loadCategoryIndex(db);
  for (const r of rows) out.set(r.m.id, toMerchantDto(r.m, r, aliases.get(r.m.id) ?? [], index));
  return out;
}

export async function getMerchant(db: Db, id: string): Promise<Merchant> {
  const found = (await merchantDtos(db, [id])).get(id);
  if (!found) throw notFound('Entidade');
  return found;
}

/** Lista por |total| decrescente (cursor = posição; a ordem muda se os dados mudarem). */
export async function listMerchants(
  db: Db,
  q: ListQuery,
  domain: { foldText(text: string): string },
): Promise<MerchantPage> {
  const where: SQL[] = [];
  if (!q.includeDeleted) where.push(isNull(merchants.deletedAt));
  if (q.kind !== undefined) where.push(eq(merchants.kind, q.kind));
  if (q.categoryId !== undefined) {
    where.push(
      sql`${merchants.categoryId} in (select id from categories where id = ${q.categoryId} or parent_id = ${q.categoryId})`,
    );
  }
  if (q.uncategorized === true) where.push(isNull(merchants.categoryId));
  if (q.uncategorized === false) where.push(sql`${merchants.categoryId} is not null`);
  if (q.q !== undefined) {
    const raw = `%${escapeLike(q.q)}%`;
    const folded = `%${escapeLike(domain.foldText(q.q))}%`;
    where.push(
      sql`(${merchants.displayName} ilike ${raw} or exists (select 1 from ${merchantAliases} where ${merchantAliases.merchantId} = ${merchants.id} and ${merchantAliases.deletedAt} is null and ${merchantAliases.key} like ${folded}))`,
    );
  }
  const having: SQL[] = [];
  if (q.from !== undefined || q.to !== undefined) having.push(sql`count(${transactions.id}) > 0`);
  if (q.uncategorized === true) {
    having.push(
      sql`count(${transactions.id}) filter (where ${transactions.kind} = 'regular' and ${transactions.categoryId} is null) > 0`,
    );
  }

  let offset = 0;
  if (q.cursor !== undefined) {
    const [pos] = decodeCursor(q.cursor, 1) as [string];
    offset = Number(pos);
    if (!/^\d{1,7}$/.test(pos)) {
      throw new ApiError(400, ErrorCode.BAD_REQUEST, 'Cursor inválido.');
    }
  }

  const rows = await db
    .select({ m: merchants, ...statsColumns })
    .from(merchants)
    .leftJoin(transactions, statsJoin(q.from, q.to))
    .where(and(...where))
    .groupBy(merchants.id)
    .having(having.length === 0 ? undefined : and(...having))
    .orderBy(
      sql`abs(coalesce(sum(${transactions.amountCents}) filter (where ${transactions.kind} = 'regular'), 0)) desc`,
      sql`count(${transactions.id}) desc`,
      merchants.id,
    )
    .limit(q.limit + 1)
    .offset(offset);

  const page = rows.slice(0, q.limit);
  const aliases = await aliasesOf(
    db,
    page.map((r) => r.m.id),
  );
  const index = await loadCategoryIndex(db);
  return {
    items: page.map((r) => toMerchantDto(r.m, r, aliases.get(r.m.id) ?? [], index)),
    nextCursor: rows.length > q.limit ? encodeCursor([String(offset + q.limit)]) : null,
  };
}

/** Aplica o patch numa entidade viva já travada; devolve quantos lançamentos mudaram. */
async function applyPatch(
  tx: Db,
  row: MerchantRow,
  patch: Patch,
  index: CategoryIndex,
  domain: CategoryDomain,
): Promise<number> {
  if (patch.categoryId !== undefined && patch.categoryId !== null) {
    assertAssignable(index, patch.categoryId);
  }
  await tx
    .update(merchants)
    .set({
      ...(patch.displayName === undefined ? {} : { displayName: patch.displayName }),
      ...(patch.categoryId === undefined ? {} : { categoryId: patch.categoryId }),
      ...(patch.kind === undefined ? {} : { kind: patch.kind }),
      ...(patch.notes === undefined ? {} : { notes: patch.notes === '' ? null : patch.notes }),
      ...(patch.isEssential === undefined ? {} : { isEssential: patch.isEssential }),
      ...bumpMerchant(),
    })
    .where(eq(merchants.id, row.id));
  if (patch.categoryId === undefined || patch.categoryId === row.categoryId) return 0;
  const changed = await recategorize(tx, eq(transactions.merchantId, row.id), domain);
  return changed.length;
}

async function lockLiveMerchants(tx: Db, ids: readonly string[]): Promise<MerchantRow[]> {
  return tx
    .select()
    .from(merchants)
    .where(and(inArray(merchants.id, [...ids]), isNull(merchants.deletedAt)))
    .orderBy(merchants.id)
    .for('update');
}

export async function updateMerchant(
  db: Db,
  caller: Caller,
  id: string,
  body: UpdateBody,
  domain: CategoryDomain,
): Promise<MerchantMutationResult> {
  const { result, operationId } = await runMutation(
    db,
    caller,
    'merchants.update',
    false,
    async (tx) => {
      await lockLedger(tx);
      const [row] = await lockLiveMerchants(tx, [id]);
      if (!row) throw notFound('Entidade');
      const index = await loadCategoryIndex(tx);
      return applyPatch(tx, row, body, index, domain);
    },
  );
  return {
    merchant: await getMerchant(db, id),
    recategorized: result,
    operationId: operationId as string,
  };
}

export async function bulkUpdateMerchants(
  db: Db,
  caller: Caller,
  body: BulkBody,
  domain: CategoryDomain,
): Promise<BulkUpdateMerchantsResult> {
  const ids = body.items.map((i) => i.id);
  const { result, operationId } = await runMutation(
    db,
    caller,
    'merchants.bulkUpdate',
    body.dryRun,
    async (tx) => {
      await lockLedger(tx);
      const rows = await lockLiveMerchants(tx, ids);
      const byId = new Map(rows.map((r) => [r.id, r]));
      const missing = ids.filter((id) => !byId.has(id));
      if (missing.length > 0) {
        throw new ApiError(404, ErrorCode.NOT_FOUND, 'Entidade não encontrada.', { ids: missing });
      }
      const index = await loadCategoryIndex(tx);
      const counts: number[] = [];
      for (const { id, ...patch } of body.items) {
        counts.push(await applyPatch(tx, byId.get(id) as MerchantRow, patch, index, domain));
      }
      const dtos = await merchantDtos(tx, ids);
      return body.items.map((item, i) => ({
        merchant: dtos.get(item.id) as Merchant,
        recategorized: counts[i] ?? 0,
      }));
    },
  );
  return {
    dryRun: body.dryRun,
    items: result,
    recategorized: result.reduce((n, i) => n + i.recategorized, 0),
    operationId,
  };
}

/**
 * Funde as origens no alvo: aliases e lançamentos passam para o alvo, as origens vão para soft
 * delete com `merged_into_id`. Alvo sem categoria herda a da 1ª origem (na ordem pedida) que tiver.
 */
export async function mergeMerchants(
  db: Db,
  caller: Caller,
  body: MergeBody,
  domain: CategoryDomain,
): Promise<MergeMerchantsResult> {
  const { result, operationId } = await runMutation(
    db,
    caller,
    'merchants.merge',
    body.dryRun,
    async (tx) => {
      await lockLedger(tx);
      const all = [body.targetId, ...body.sourceIds];
      const rows = await lockLiveMerchants(tx, all);
      const byId = new Map(rows.map((r) => [r.id, r]));
      const missing = all.filter((id) => !byId.has(id));
      if (missing.length > 0) {
        throw new ApiError(
          422,
          CategoryErrorCode.MERCHANT_MERGE_INVALID,
          'Entidade inexistente ou já apagada/fundida no merge.',
          { ids: missing },
        );
      }
      const target = byId.get(body.targetId) as MerchantRow;
      if (target.categoryId === null) {
        const inherit = body.sourceIds
          .map((id) => byId.get(id)?.categoryId ?? null)
          .find((c) => c !== null);
        if (inherit) {
          await tx
            .update(merchants)
            .set({ categoryId: inherit, ...bumpMerchant() })
            .where(eq(merchants.id, target.id));
        }
      }
      const aliases = await tx
        .update(merchantAliases)
        .set({
          merchantId: target.id,
          version: sql`${merchantAliases.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(inArray(merchantAliases.merchantId, body.sourceIds))
        .returning({ id: merchantAliases.id, deletedAt: merchantAliases.deletedAt });
      const moved = await tx
        .update(transactions)
        .set({
          merchantId: target.id,
          version: sql`${transactions.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(inArray(transactions.merchantId, body.sourceIds))
        .returning({ id: transactions.id, deletedAt: transactions.deletedAt });
      await tx
        .update(merchants)
        .set({ deletedAt: sql`now()`, mergedIntoId: target.id, ...bumpMerchant() })
        .where(inArray(merchants.id, body.sourceIds));
      const changed = await recategorize(tx, eq(transactions.merchantId, target.id), domain);
      const merchant = (await merchantDtos(tx, [target.id])).get(target.id) as Merchant;
      return {
        merchant,
        aliasesMoved: aliases.filter((a) => a.deletedAt === null).length,
        transactionsMoved: moved.filter((t) => t.deletedAt === null).length,
        recategorized: changed.length,
      };
    },
  );
  return { dryRun: body.dryRun, ...result, operationId };
}
