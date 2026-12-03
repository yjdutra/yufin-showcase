import { and, asc, eq, inArray, isNotNull, isNull, type SQL, sql } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { newId } from '../db/ids.ts';
import {
  accounts,
  categories,
  categoryRules,
  merchantAliases,
  merchants,
  transactions,
} from '../db/schema/index.ts';
import { statementKindColumn } from './account-kind.ts';
import {
  type CategoryDomain,
  type CategorySourceValue,
  type ResolvedCategory,
  type RuleView,
  resolveCategory,
} from './category-domain.ts';

/**
 * Aplicação da categoria efetiva e ligação de lançamentos a entidades. Sempre dentro de uma
 * `withOperation` (quem chama abre a operação): auditado e reversível pelo undo genérico.
 */

/** Lock que serializa importações e mudanças de entidade/alias (mesmo da importação). */
const LEDGER_LOCK = 'yufin.import';

export async function lockLedger(tx: Db): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${LEDGER_LOCK}))`);
}

const bump = () => ({ version: sql`${transactions.version} + 1`, updatedAt: sql`now()` });

/** Regras vivas (opcionalmente só algumas), no formato da porta. */
export async function loadRules(tx: Db, ruleIds?: readonly string[]): Promise<RuleView[]> {
  const rows = await tx
    .select()
    .from(categoryRules)
    .where(
      and(
        isNull(categoryRules.deletedAt),
        ruleIds === undefined ? undefined : inArray(categoryRules.id, [...ruleIds]),
      ),
    )
    .orderBy(asc(categoryRules.priority), asc(categoryRules.id));
  return rows.map((r) => ({
    id: r.id,
    categoryId: r.categoryId,
    matchType: r.matchType,
    pattern: r.pattern,
    sign: r.sign,
    accountKind: r.accountKind,
    priority: r.priority,
  }));
}

/** `system_key` → id das categorias de sistema vivas. */
async function systemCategoryIds(tx: Db): Promise<Map<string, string>> {
  const rows = await tx
    .select({ id: categories.id, systemKey: categories.systemKey })
    .from(categories)
    .where(and(isNotNull(categories.systemKey), isNull(categories.deletedAt)));
  return new Map(rows.map((r) => [r.systemKey as string, r.id]));
}

export interface CategoryChange {
  id: string;
  amountCents: number;
  from: { categoryId: string | null; source: CategorySourceValue | null };
  to: ResolvedCategory;
}

export interface RecategorizeOptions {
  /** Só estas regras entram na avaliação (padrão: todas as vivas). */
  ruleIds?: readonly string[];
}

/**
 * Recalcula a categoria efetiva dos lançamentos vivos que casam `where` e grava as que mudaram
 * (manual nunca muda). Devolve as mudanças.
 */
export async function recategorize(
  tx: Db,
  where: SQL | undefined,
  domain: CategoryDomain,
  options: RecategorizeOptions = {},
): Promise<CategoryChange[]> {
  const rows = await tx
    .select({
      id: transactions.id,
      kind: transactions.kind,
      amountCents: transactions.amountCents,
      descriptionRaw: transactions.descriptionRaw,
      descriptionNorm: transactions.descriptionNorm,
      categoryId: transactions.categoryId,
      categorySource: transactions.categorySource,
      categoryRuleId: transactions.categoryRuleId,
      accountKind: statementKindColumn(),
      merchantCategoryId: merchants.categoryId,
      merchantDeletedAt: merchants.deletedAt,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .leftJoin(merchants, eq(merchants.id, transactions.merchantId))
    .where(and(isNull(transactions.deletedAt), where))
    .orderBy(asc(transactions.id))
    .for('update', { of: transactions });
  if (rows.length === 0) return [];

  const rules = await loadRules(tx, options.ruleIds);
  const systemIds = await systemCategoryIds(tx);
  const changes: CategoryChange[] = [];

  for (const r of rows) {
    if (r.categorySource === 'manual' && r.categoryId !== null) continue;
    const hint = domain.systemCategoryFor(r.descriptionRaw, r.accountKind);
    const systemId = hint ? (systemIds.get(hint.systemKey) ?? null) : null;
    const to = resolveCategory(
      {
        kind: r.kind,
        descriptionNorm: r.descriptionNorm,
        accountKind: r.accountKind,
        amountCents: r.amountCents,
        current: { categoryId: r.categoryId, source: r.categorySource },
        system: hint && systemId ? { categoryId: systemId, strength: hint.strength } : null,
        merchantCategoryId: r.merchantDeletedAt === null ? r.merchantCategoryId : null,
      },
      rules,
      domain,
    );
    if (
      to.categoryId === r.categoryId &&
      to.source === r.categorySource &&
      to.ruleId === r.categoryRuleId
    ) {
      continue;
    }
    changes.push({
      id: r.id,
      amountCents: r.amountCents,
      from: { categoryId: r.categoryId, source: r.categorySource },
      to,
    });
  }

  await writeCategories(tx, changes);
  return changes;
}

/** Grava as categorias, agrupando por destino (um UPDATE por combinação). */
export async function writeCategories(
  tx: Db,
  changes: readonly { id: string; to: ResolvedCategory }[],
): Promise<void> {
  const groups = new Map<string, { to: ResolvedCategory; ids: string[] }>();
  for (const c of changes) {
    const k = `${c.to.categoryId}|${c.to.source}|${c.to.ruleId}`;
    const g = groups.get(k) ?? { to: c.to, ids: [] };
    g.ids.push(c.id);
    groups.set(k, g);
  }
  for (const { to, ids } of groups.values()) {
    for (let i = 0; i < ids.length; i += 500) {
      await tx
        .update(transactions)
        .set({
          categoryId: to.categoryId,
          categorySource: to.source,
          categoryRuleId: to.ruleId,
          ...bump(),
        })
        .where(inArray(transactions.id, ids.slice(i, i + 500)));
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Entidades

export interface MerchantLinkInput {
  id: string;
  descriptionRaw: string;
  accountKind: 'checking' | 'credit_card';
  merchantId: string | null;
}

/**
 * Liga lançamentos às entidades pela chave do domínio. Chave nova (que não seja linha de sistema)
 * cria a entidade (apelido sugerido, sem categoria) e o alias; alias ou entidade apagados (undo)
 * voltam. Devolve quantas entidades foram criadas e os ids cujo `merchant_id` mudou.
 */
export async function linkMerchants(
  tx: Db,
  rows: readonly MerchantLinkInput[],
  domain: CategoryDomain,
): Promise<{ created: number; changedIds: string[] }> {
  if (rows.length === 0) return { created: 0, changedIds: [] };
  const described = rows.map((r) => ({
    row: r,
    d: domain.describeMerchant(r.descriptionRaw, r.accountKind),
  }));
  const keys = [...new Set(described.map((x) => x.d.key))];

  const merchantByKey = new Map<string, string>();
  for (let i = 0; i < keys.length; i += 500) {
    const found = await tx
      .select({
        aliasId: merchantAliases.id,
        key: merchantAliases.key,
        aliasDeletedAt: merchantAliases.deletedAt,
        merchantId: merchants.id,
        merchantDeletedAt: merchants.deletedAt,
        mergedIntoId: merchants.mergedIntoId,
      })
      .from(merchantAliases)
      .innerJoin(merchants, eq(merchants.id, merchantAliases.merchantId))
      .where(inArray(merchantAliases.key, keys.slice(i, i + 500)))
      .for('update', { of: merchantAliases });
    for (const f of found) {
      let merchantId = f.merchantId;
      if (f.merchantDeletedAt !== null) {
        if (f.mergedIntoId !== null) {
          // Fundida: o alias deveria ter ido junto; segue para o alvo.
          merchantId = await liveMergeTarget(tx, f.mergedIntoId);
          await tx
            .update(merchantAliases)
            .set({
              merchantId,
              version: sql`${merchantAliases.version} + 1`,
              updatedAt: sql`now()`,
            })
            .where(eq(merchantAliases.id, f.aliasId));
        } else {
          await tx
            .update(merchants)
            .set({ deletedAt: null, version: sql`${merchants.version} + 1`, updatedAt: sql`now()` })
            .where(eq(merchants.id, merchantId));
        }
      }
      if (f.aliasDeletedAt !== null) {
        await tx
          .update(merchantAliases)
          .set({
            deletedAt: null,
            version: sql`${merchantAliases.version} + 1`,
            updatedAt: sql`now()`,
          })
          .where(eq(merchantAliases.id, f.aliasId));
      }
      merchantByKey.set(f.key, merchantId);
    }
  }

  let created = 0;
  for (const { d } of described) {
    if (merchantByKey.has(d.key) || d.systemLine) continue;
    const merchantId = newId();
    await tx.insert(merchants).values({
      id: merchantId,
      displayName: d.displayName.slice(0, 80) || d.key.slice(0, 80),
      kind: d.kind,
    });
    await tx.insert(merchantAliases).values({ id: newId(), key: d.key, merchantId });
    merchantByKey.set(d.key, merchantId);
    created++;
  }

  const byMerchant = new Map<string, string[]>();
  for (const { row, d } of described) {
    const target = merchantByKey.get(d.key) ?? null;
    if (target === null || target === row.merchantId) continue;
    const list = byMerchant.get(target) ?? [];
    list.push(row.id);
    byMerchant.set(target, list);
  }
  const changedIds: string[] = [];
  for (const [merchantId, ids] of byMerchant) {
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      await tx
        .update(transactions)
        .set({ merchantId, ...bump() })
        .where(inArray(transactions.id, chunk));
      changedIds.push(...chunk);
    }
  }
  return { created, changedIds };
}

/**
 * Segue `merged_into_id` até uma entidade viva (com teto contra ciclo). A última da cadeia, se
 * apagada sem merge (undo), volta.
 */
async function liveMergeTarget(tx: Db, startId: string): Promise<string> {
  let id = startId;
  for (let i = 0; i < 20; i++) {
    const [row] = await tx
      .select({ deletedAt: merchants.deletedAt, mergedIntoId: merchants.mergedIntoId })
      .from(merchants)
      .where(eq(merchants.id, id));
    if (!row || row.deletedAt === null) return id;
    if (row.mergedIntoId === null) {
      await tx
        .update(merchants)
        .set({ deletedAt: null, version: sql`${merchants.version} + 1`, updatedAt: sql`now()` })
        .where(eq(merchants.id, id));
      return id;
    }
    id = row.mergedIntoId;
  }
  return id;
}
