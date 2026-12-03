import type {
  Category,
  CategoryColor,
  CategoryIcon,
  CategoryRef,
  MerchantRef,
} from '@yufin/contracts';
import { inArray } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import {
  type CategoryRow,
  categories,
  type MerchantRow,
  merchants,
  type TransactionRow,
} from '../db/schema/index.ts';

/**
 * Referências compactas de categoria e entidade usadas nos DTOs (lançamento, entidade, regra,
 * relatórios). A tabela de categorias é pequena (≈ 90 linhas): carrega inteira, inclusive as
 * apagadas (um lançamento antigo pode apontar para uma).
 */

export type CategoryIndex = ReadonlyMap<string, CategoryRow>;

export async function loadCategoryIndex(db: Db): Promise<CategoryIndex> {
  const rows = await db.select().from(categories);
  return new Map(rows.map((r) => [r.id, r]));
}

export function toCategoryDto(row: CategoryRow): Category {
  return {
    id: row.id,
    parentId: row.parentId,
    key: row.key,
    name: row.name,
    kind: row.kind,
    systemKey: row.systemKey,
    color: row.color as CategoryColor,
    icon: row.icon as CategoryIcon,
    isEssential: row.isEssential,
    sortOrder: row.sortOrder,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function categoryRef(index: CategoryIndex, id: string | null): CategoryRef | null {
  if (id === null) return null;
  const row = index.get(id);
  if (!row) return null;
  const parent = row.parentId === null ? undefined : index.get(row.parentId);
  return {
    id: row.id,
    name: row.name,
    parentId: row.parentId,
    parentName: parent?.name ?? null,
    kind: row.kind,
    systemKey: row.systemKey,
    color: row.color as CategoryColor,
    icon: row.icon as CategoryIcon,
  };
}

/** Grupo de 1º nível da categoria (ela mesma, se já é grupo). */
export function topLevelId(index: CategoryIndex, id: string): string {
  const row = index.get(id);
  return row?.parentId ?? id;
}

export function toMerchantRef(row: Pick<MerchantRow, 'id' | 'displayName' | 'kind'>): MerchantRef {
  return { id: row.id, displayName: row.displayName, kind: row.kind };
}

/** Entidades por id (inclusive apagadas: o lançamento continua mostrando o apelido). */
export async function loadMerchantRefs(
  db: Db,
  ids: Iterable<string | null>,
): Promise<Map<string, MerchantRef>> {
  const unique = [...new Set([...ids].filter((id): id is string => id !== null))];
  if (unique.length === 0) return new Map();
  const rows = await db
    .select({ id: merchants.id, displayName: merchants.displayName, kind: merchants.kind })
    .from(merchants)
    .where(inArray(merchants.id, unique));
  return new Map(rows.map((r) => [r.id, toMerchantRef(r)]));
}

export interface TransactionRefs {
  categories: CategoryIndex;
  merchants: ReadonlyMap<string, MerchantRef>;
}

export async function loadTransactionRefs(
  db: Db,
  rows: readonly Pick<TransactionRow, 'merchantId'>[],
): Promise<TransactionRefs> {
  // Em sequência: pode rodar dentro de uma transação (uma conexão só).
  const categoryIndex = await loadCategoryIndex(db);
  const merchantRefs = await loadMerchantRefs(
    db,
    rows.map((r) => r.merchantId),
  );
  return { categories: categoryIndex, merchants: merchantRefs };
}
