import {
  ApiError,
  type ApplyCategoryRulesBodySchema,
  type ApplyCategoryRulesResult,
  type Category,
  CategoryErrorCode,
  type CategoryMutationResult,
  type CategoryRule,
  type CategoryRuleMutationResult,
  type CreateCategoryBodySchema,
  type DeleteCategoryResult,
  LedgerErrorCode,
  RULES_APPLY_MAX,
  type UpdateCategoryBodySchema,
  type UpdateCategoryRuleBodySchema,
  type UpsertCategoryRuleBodySchema,
} from '@yufin/contracts';
import { and, asc, eq, gte, isNull, lte, ne, or, type SQL, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Caller } from '../caller.ts';
import type { Db } from '../db/client.ts';
import { newId } from '../db/ids.ts';
import {
  type CategoryRow,
  type CategoryRuleRow,
  categories,
  categoryRules,
  merchants,
  transactions,
} from '../db/schema/index.ts';
import { withOperation } from '../db/with-operation.ts';
import { lockLedger, recategorize, writeCategories } from './categorization.ts';
import type { CategoryDomain } from './category-domain.ts';
import { notFound } from './ledger-read.ts';
import { assertBulkLimit, assertExpectedCount, pgCode, runMutation } from './mutation.ts';
import { type CategoryIndex, categoryRef, loadCategoryIndex, toCategoryDto } from './refs.ts';

/** Categorias e regras de categoria (Marco B). Mutação sempre em `withOperation`. */

type CreateBody = z.output<typeof CreateCategoryBodySchema>;
type UpdateBody = z.output<typeof UpdateCategoryBodySchema>;
type UpsertRuleBody = z.output<typeof UpsertCategoryRuleBodySchema>;
type UpdateRuleBody = z.output<typeof UpdateCategoryRuleBodySchema>;
type ApplyRulesBody = z.output<typeof ApplyCategoryRulesBodySchema>;

const bumpCat = () => ({ version: sql`${categories.version} + 1`, updatedAt: sql`now()` });
const bumpRule = () => ({ version: sql`${categoryRules.version} + 1`, updatedAt: sql`now()` });

function invalid(reason: string, message: string, details: Record<string, unknown> = {}): ApiError {
  return new ApiError(422, CategoryErrorCode.CATEGORY_INVALID, message, { reason, ...details });
}

/**
 * Categoria que pode ir para um lançamento `regular` ou ser padrão de entidade/regra: viva, folha
 * (filha, ou grupo sem filhas como `estornos`/`a_classificar`) e que não seja transferência nem
 * movimento de dívida.
 */
export function assertAssignable(index: CategoryIndex, id: string): CategoryRow {
  const row = index.get(id);
  if (!row || row.deletedAt !== null) throw notFound('Categoria');
  for (const c of index.values()) {
    if (c.parentId === id && c.deletedAt === null) {
      throw invalid('not_leaf', 'Escolha uma categoria do grupo (o grupo tem categorias filhas).', {
        categoryId: id,
      });
    }
  }
  if (row.kind === 'transfer' || row.kind === 'debt') {
    throw invalid(
      'not_assignable',
      'Categoria de transferência ou movimento de dívida não vai em lançamento: use transfers.* ou o tipo do lançamento.',
      { categoryId: id },
    );
  }
  return row;
}

async function lockCategory(tx: Db, id: string): Promise<CategoryRow> {
  const [row] = await tx
    .select()
    .from(categories)
    .where(and(eq(categories.id, id), isNull(categories.deletedAt)))
    .for('update');
  if (!row) throw notFound('Categoria');
  return row;
}

async function assertUniqueName(
  tx: Db,
  parentId: string | null,
  name: string,
  exceptId?: string,
): Promise<void> {
  const [dup] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        isNull(categories.deletedAt),
        parentId === null ? isNull(categories.parentId) : eq(categories.parentId, parentId),
        sql`lower(${categories.name}) = lower(${name})`,
        exceptId === undefined ? undefined : ne(categories.id, exceptId),
      ),
    )
    .limit(1);
  if (dup) {
    throw new ApiError(
      409,
      CategoryErrorCode.CATEGORY_DUPLICATE,
      `Já existe a categoria "${name}" neste nível.`,
      { categoryId: dup.id },
    );
  }
}

/** Grupo válido para receber filhas: vivo, de 1º nível e não de sistema. */
async function assertParent(tx: Db, parentId: string): Promise<CategoryRow> {
  const [parent] = await tx
    .select()
    .from(categories)
    .where(and(eq(categories.id, parentId), isNull(categories.deletedAt)));
  if (!parent) throw notFound('Grupo de categoria');
  if (parent.parentId !== null) {
    throw invalid('depth', 'Categorias têm só 2 níveis: o grupo escolhido já é uma filha.');
  }
  if (parent.systemKey !== null) {
    throw invalid(
      'system_parent',
      'Não dá para criar ou mover categoria para um grupo de sistema.',
    );
  }
  return parent;
}

function orderCategories(rows: readonly CategoryRow[]): CategoryRow[] {
  const bySort = (a: CategoryRow, b: CategoryRow) =>
    a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id);
  const groups = rows.filter((r) => r.parentId === null).sort(bySort);
  const out: CategoryRow[] = [];
  const seen = new Set<string>();
  for (const g of groups) {
    out.push(g);
    seen.add(g.id);
    for (const c of rows.filter((r) => r.parentId === g.id).sort(bySort)) {
      out.push(c);
      seen.add(c.id);
    }
  }
  // Filhas cujo grupo não está na lista (ex.: grupo apagado e filha viva) vão no fim.
  for (const r of rows) if (!seen.has(r.id)) out.push(r);
  return out;
}

export async function listCategories(db: Db, includeDeleted: boolean): Promise<Category[]> {
  const rows = await db
    .select()
    .from(categories)
    .where(includeDeleted ? undefined : isNull(categories.deletedAt));
  return orderCategories(rows).map(toCategoryDto);
}

export async function createCategory(
  db: Db,
  caller: Caller,
  body: CreateBody,
): Promise<CategoryMutationResult> {
  const { result, operationId } = await withOperation(
    db,
    caller,
    { action: 'categories.create' },
    async (tx) => {
      const parent = body.parentId === null ? null : await assertParent(tx, body.parentId);
      if (parent && body.kind !== undefined && body.kind !== parent.kind) {
        throw invalid('kind', 'A natureza da filha vem do grupo; omita kind.');
      }
      await assertUniqueName(tx, body.parentId, body.name);
      const kind = parent?.kind ?? body.kind ?? 'expense';
      const sortOrder =
        body.sortOrder ??
        (await tx
          .select({ n: sql<number>`coalesce(max(${categories.sortOrder}) + 1, 0)::int` })
          .from(categories)
          .where(
            and(
              isNull(categories.deletedAt),
              body.parentId === null
                ? isNull(categories.parentId)
                : eq(categories.parentId, body.parentId),
            ),
          )
          .then((r) => Number(r[0]?.n ?? 0)));
      const [row] = await tx
        .insert(categories)
        .values({
          id: newId(),
          parentId: body.parentId,
          name: body.name,
          kind,
          color: body.color ?? parent?.color ?? (kind === 'income' ? 'cat-6' : 'cat-1'),
          icon: body.icon ?? parent?.icon ?? 'Tag',
          isEssential: body.isEssential,
          sortOrder,
        })
        .returning();
      return row as CategoryRow;
    },
  );
  return { category: toCategoryDto(result), operationId };
}

export async function updateCategory(
  db: Db,
  caller: Caller,
  id: string,
  body: UpdateBody,
): Promise<CategoryMutationResult> {
  const { result, operationId } = await withOperation(
    db,
    caller,
    { action: 'categories.update' },
    async (tx) => {
      const row = await lockCategory(tx, id);
      if (row.systemKey !== null) {
        throw new ApiError(
          409,
          CategoryErrorCode.CATEGORY_SYSTEM,
          'Categoria de sistema não pode ser alterada.',
        );
      }
      const parentId = body.parentId === undefined ? row.parentId : body.parentId;
      let kind = row.kind;
      if (body.parentId !== undefined && body.parentId !== row.parentId) {
        if (body.parentId === id) throw invalid('depth', 'Uma categoria não pode ser filha de si.');
        if (body.parentId !== null) {
          const [child] = await tx
            .select({ id: categories.id })
            .from(categories)
            .where(and(eq(categories.parentId, id), isNull(categories.deletedAt)))
            .limit(1);
          if (child) {
            throw invalid('depth', 'Um grupo com filhas não pode virar filha (só 2 níveis).');
          }
          kind = (await assertParent(tx, body.parentId)).kind;
        }
      }
      const name = body.name ?? row.name;
      if (body.name !== undefined || body.parentId !== undefined) {
        await assertUniqueName(tx, parentId, name, id);
      }
      const [updated] = await tx
        .update(categories)
        .set({
          name,
          parentId,
          kind,
          ...(body.color === undefined ? {} : { color: body.color }),
          ...(body.icon === undefined ? {} : { icon: body.icon }),
          ...(body.isEssential === undefined ? {} : { isEssential: body.isEssential }),
          ...(body.sortOrder === undefined ? {} : { sortOrder: body.sortOrder }),
          ...bumpCat(),
        })
        .where(eq(categories.id, id))
        .returning();
      return updated as CategoryRow;
    },
  );
  return { category: toCategoryDto(result), operationId };
}

export async function deleteCategory(
  db: Db,
  caller: Caller,
  id: string,
  reassignTo: string | undefined,
  domain: CategoryDomain,
): Promise<DeleteCategoryResult> {
  const { result, operationId } = await withOperation(
    db,
    caller,
    { action: 'categories.delete' },
    async (tx) => {
      await lockLedger(tx);
      const row = await lockCategory(tx, id);
      if (row.systemKey !== null) {
        throw new ApiError(
          409,
          CategoryErrorCode.CATEGORY_SYSTEM,
          'Categoria de sistema não pode ser apagada.',
        );
      }
      const [child] = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.parentId, id), isNull(categories.deletedAt)))
        .limit(1);
      if (child) {
        throw new ApiError(
          409,
          CategoryErrorCode.CATEGORY_HAS_CHILDREN,
          'O grupo tem categorias: apague ou mova as filhas antes.',
        );
      }
      let target: CategoryRow | null = null;
      if (reassignTo !== undefined) {
        if (reassignTo === id) throw invalid('reassign', 'reassignTo precisa ser outra categoria.');
        const index = await loadCategoryIndex(tx);
        target = assertAssignable(index, reassignTo);
        if (target.kind !== row.kind) {
          throw invalid('reassign_kind', 'reassignTo precisa ter a mesma natureza.', {
            expected: row.kind,
            actual: target.kind,
          });
        }
      }
      const targetId = target?.id ?? null;

      const merchantRows = await tx
        .update(merchants)
        .set({
          categoryId: targetId,
          version: sql`${merchants.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(and(eq(merchants.categoryId, id), isNull(merchants.deletedAt)))
        .returning({ id: merchants.id });

      const ruleRows = await tx
        .update(categoryRules)
        .set(
          targetId === null
            ? { deletedAt: sql`now()`, ...bumpRule() }
            : { categoryId: targetId, ...bumpRule() },
        )
        .where(and(eq(categoryRules.categoryId, id), isNull(categoryRules.deletedAt)))
        .returning({ id: categoryRules.id });

      // Manuais: vão para o destino (continuam manuais) ou ficam sem categoria.
      const manual = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(
          and(
            eq(transactions.categoryId, id),
            eq(transactions.categorySource, 'manual'),
            isNull(transactions.deletedAt),
          ),
        );
      await writeCategories(
        tx,
        manual.map((m) => ({
          id: m.id,
          to:
            targetId === null
              ? { categoryId: null, source: null, ruleId: null }
              : { categoryId: targetId, source: 'manual', ruleId: null },
        })),
      );
      // Os demais seguem a precedência (entidade/regra já apontam para o destino).
      const changed = await recategorize(
        tx,
        and(eq(transactions.categoryId, id), ne(transactions.categorySource, 'manual')),
        domain,
      );

      const [deleted] = await tx
        .update(categories)
        .set({ deletedAt: sql`now()`, ...bumpCat() })
        .where(eq(categories.id, id))
        .returning();
      return {
        category: deleted as CategoryRow,
        transactionsAffected: manual.length + changed.length,
        merchantsAffected: merchantRows.length,
        rulesDeleted: targetId === null ? ruleRows.length : 0,
        rulesMoved: targetId === null ? 0 : ruleRows.length,
      };
    },
  );
  return {
    category: toCategoryDto(result.category),
    transactionsAffected: result.transactionsAffected,
    merchantsAffected: result.merchantsAffected,
    rulesDeleted: result.rulesDeleted,
    rulesMoved: result.rulesMoved,
    operationId,
  };
}

// ---------------------------------------------------------------------------------------------
// Regras

function toRuleDto(row: CategoryRuleRow, index: CategoryIndex): CategoryRule {
  const category = categoryRef(index, row.categoryId);
  if (!category) throw new Error(`regra ${row.id} aponta para categoria inexistente`);
  return {
    id: row.id,
    category,
    matchType: row.matchType,
    pattern: row.pattern,
    sign: row.sign,
    accountKind: row.accountKind,
    priority: row.priority,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listCategoryRules(
  db: Db,
  categoryId: string | undefined,
  domain: CategoryDomain,
): Promise<CategoryRule[]> {
  const rows = await db
    .select()
    .from(categoryRules)
    .where(
      and(
        isNull(categoryRules.deletedAt),
        categoryId === undefined ? undefined : eq(categoryRules.categoryId, categoryId),
      ),
    )
    .orderBy(asc(categoryRules.priority), asc(categoryRules.id));
  const index = await loadCategoryIndex(db);
  return domain.sortRules(rows).map((r) => toRuleDto(r, index));
}

function normalizedPattern(raw: string, domain: CategoryDomain): string {
  const p = domain.normalizeRulePattern(raw);
  if (p.length < 2 || p.length > 120) {
    throw invalid('pattern', 'O padrão precisa ter de 2 a 120 letras ou números.');
  }
  return p;
}

async function assertRuleCategory(tx: Db, categoryId: string): Promise<void> {
  const index = await loadCategoryIndex(tx);
  assertAssignable(index, categoryId);
}

function ruleConflict(err: unknown): never {
  if (pgCode(err) === '23505') {
    throw new ApiError(
      409,
      LedgerErrorCode.CONFLICT,
      'Já existe uma regra com o mesmo padrão, tipo, sinal e conta.',
    );
  }
  throw err;
}

export async function upsertCategoryRule(
  db: Db,
  caller: Caller,
  body: UpsertRuleBody,
  domain: CategoryDomain,
): Promise<CategoryRuleMutationResult> {
  const pattern = normalizedPattern(body.pattern, domain);
  const { result, operationId } = await withOperation(
    db,
    caller,
    { action: 'categoryRules.upsert' },
    async (tx) => {
      await assertRuleCategory(tx, body.categoryId);
      const [found] = await tx
        .select()
        .from(categoryRules)
        .where(
          and(
            isNull(categoryRules.deletedAt),
            eq(categoryRules.matchType, body.matchType),
            eq(categoryRules.pattern, pattern),
            body.sign === null ? isNull(categoryRules.sign) : eq(categoryRules.sign, body.sign),
            body.accountKind === null
              ? isNull(categoryRules.accountKind)
              : eq(categoryRules.accountKind, body.accountKind),
          ),
        )
        .for('update');
      if (found) {
        const [row] = await tx
          .update(categoryRules)
          .set({
            categoryId: body.categoryId,
            ...(body.priority === undefined ? {} : { priority: body.priority }),
            ...bumpRule(),
          })
          .where(eq(categoryRules.id, found.id))
          .returning();
        return { row: row as CategoryRuleRow, created: false };
      }
      const [row] = await tx
        .insert(categoryRules)
        .values({
          id: newId(),
          categoryId: body.categoryId,
          matchType: body.matchType,
          pattern,
          sign: body.sign,
          accountKind: body.accountKind,
          priority: body.priority ?? 100,
        })
        .returning();
      return { row: row as CategoryRuleRow, created: true };
    },
  );
  const index = await loadCategoryIndex(db);
  return { rule: toRuleDto(result.row, index), created: result.created, operationId };
}

export async function updateCategoryRule(
  db: Db,
  caller: Caller,
  id: string,
  body: UpdateRuleBody,
  domain: CategoryDomain,
): Promise<CategoryRuleMutationResult> {
  const pattern = body.pattern === undefined ? undefined : normalizedPattern(body.pattern, domain);
  let out: { result: CategoryRuleRow; operationId: string };
  try {
    out = await withOperation(db, caller, { action: 'categoryRules.update' }, async (tx) => {
      const [row] = await tx
        .select()
        .from(categoryRules)
        .where(and(eq(categoryRules.id, id), isNull(categoryRules.deletedAt)))
        .for('update');
      if (!row) throw notFound('Regra');
      if (body.categoryId !== undefined) await assertRuleCategory(tx, body.categoryId);
      const [updated] = await tx
        .update(categoryRules)
        .set({
          ...(body.categoryId === undefined ? {} : { categoryId: body.categoryId }),
          ...(body.matchType === undefined ? {} : { matchType: body.matchType }),
          ...(pattern === undefined ? {} : { pattern }),
          ...(body.sign === undefined ? {} : { sign: body.sign }),
          ...(body.accountKind === undefined ? {} : { accountKind: body.accountKind }),
          ...(body.priority === undefined ? {} : { priority: body.priority }),
          ...bumpRule(),
        })
        .where(eq(categoryRules.id, id))
        .returning();
      return updated as CategoryRuleRow;
    });
  } catch (err) {
    ruleConflict(err);
  }
  const index = await loadCategoryIndex(db);
  return { rule: toRuleDto(out.result, index), created: false, operationId: out.operationId };
}

export async function deleteCategoryRule(
  db: Db,
  caller: Caller,
  id: string,
): Promise<CategoryRuleMutationResult> {
  const { result, operationId } = await withOperation(
    db,
    caller,
    { action: 'categoryRules.delete' },
    async (tx) => {
      const [row] = await tx
        .update(categoryRules)
        .set({ deletedAt: sql`now()`, ...bumpRule() })
        .where(and(eq(categoryRules.id, id), isNull(categoryRules.deletedAt)))
        .returning();
      if (!row) throw notFound('Regra');
      return row;
    },
  );
  const index = await loadCategoryIndex(db);
  return { rule: toRuleDto(result, index), created: false, operationId };
}

/**
 * Reaplica as regras (com a precedência completa: entidade com categoria vence). Escopo:
 * `uncategorized` = `regular` sem categoria; `nonManual` = também os que vieram de regra.
 */
export async function applyCategoryRules(
  db: Db,
  caller: Caller,
  body: ApplyRulesBody,
  domain: CategoryDomain,
): Promise<ApplyCategoryRulesResult> {
  const where: SQL[] = [eq(transactions.kind, 'regular')];
  where.push(
    body.scope === 'uncategorized'
      ? isNull(transactions.categoryId)
      : (or(isNull(transactions.categorySource), eq(transactions.categorySource, 'rule')) as SQL),
  );
  if (body.from !== undefined) where.push(gte(transactions.date, body.from));
  if (body.to !== undefined) where.push(lte(transactions.date, body.to));

  const { result, operationId } = await runMutation(
    db,
    caller,
    'categoryRules.apply',
    body.dryRun,
    async (tx) => {
      await lockLedger(tx);
      const [evaluated] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(transactions)
        .where(and(isNull(transactions.deletedAt), ...where));
      const changes = await recategorize(tx, and(...where), domain, {
        ...(body.ruleIds === undefined ? {} : { ruleIds: body.ruleIds }),
      });
      assertBulkLimit(changes.length, RULES_APPLY_MAX);
      if (!body.dryRun) assertExpectedCount(body.expectedCount, changes.length);
      const index = await loadCategoryIndex(tx);
      const by = new Map<
        string,
        { categoryId: string | null; count: number; totalCents: number }
      >();
      for (const c of changes) {
        const k = c.to.categoryId ?? '';
        const a = by.get(k) ?? { categoryId: c.to.categoryId, count: 0, totalCents: 0 };
        a.count++;
        a.totalCents += c.amountCents;
        by.set(k, a);
      }
      return {
        evaluated: Number(evaluated?.n ?? 0),
        changed: changes.length,
        byCategory: [...by.values()]
          .sort((a, b) => b.count - a.count)
          .map((a) => ({
            category: categoryRef(index, a.categoryId),
            count: a.count,
            totalCents: a.totalCents,
          })),
      };
    },
  );
  return { dryRun: body.dryRun, ...result, operationId };
}
