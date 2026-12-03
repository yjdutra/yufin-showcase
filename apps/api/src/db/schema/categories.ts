import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Categorias, regras e entidades (Etapa 03, Marco B; migration 0006_categories). Todas auditadas
 * (`yufin_attach_audit`), com `version` e `deleted_at` (soft delete), UUIDv7 gerado na app.
 */

export const CATEGORY_KINDS = ['expense', 'income', 'transfer', 'debt', 'fee'] as const;
export const RULE_MATCH_TYPES = ['equals', 'prefix', 'contains'] as const;
export const RULE_SIGNS = ['negative', 'positive'] as const;
export const MERCHANT_KINDS = ['business', 'person', 'government', 'unknown'] as const;
/** Precedência: manual > system > merchant > rule (ver `services/categorization.ts`). */
export const CATEGORY_SOURCES = ['manual', 'system', 'merchant', 'rule'] as const;

const audited = {
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
};

/**
 * Categoria em 2 níveis. `key` = chave estável da taxonomia do domínio (`grupo` ou `grupo.filha`;
 * nula nas criadas pelo usuário). `system_key` não nulo = categoria de sistema (imutável).
 */
export const categories = pgTable(
  'categories',
  {
    id: uuid('id').primaryKey(),
    parentId: uuid('parent_id').references((): AnyPgColumn => categories.id),
    key: text('key'),
    name: text('name').notNull(),
    kind: text('kind', { enum: CATEGORY_KINDS }).notNull(),
    systemKey: text('system_key'),
    /** Chave do token (`cat-1…6`, `cat-neutral`, `interest`), nunca hex. */
    color: text('color').notNull(),
    /** Nome do ícone do Lucide (lista fechada dos contratos). */
    icon: text('icon').notNull(),
    isEssential: boolean('is_essential').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    ...audited,
  },
  (t) => [
    unique('categories_key_unique').on(t.key),
    unique('categories_system_key_unique').on(t.systemKey),
    check(
      'categories_kind_check',
      sql`${t.kind} in ('expense', 'income', 'transfer', 'debt', 'fee')`,
    ),
    check(
      'categories_color_check',
      sql`${t.color} in ('cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6', 'cat-neutral', 'interest')`,
    ),
    check('categories_name_len_check', sql`char_length(${t.name}) between 1 and 60`),
    check(
      'categories_not_own_parent_check',
      sql`${t.parentId} is null or ${t.parentId} <> ${t.id}`,
    ),
    // Nome único por nível entre as vivas (sem caixa).
    uniqueIndex('categories_live_name_idx')
      .on(
        sql`coalesce(${t.parentId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
        sql`lower(${t.name})`,
      )
      .where(sql`${t.deletedAt} is null`),
    index('categories_parent_idx').on(t.parentId),
  ],
);

/** Regra de categoria sobre a chave normalizada da descrição (`matchRule` do domínio). */
export const categoryRules = pgTable(
  'category_rules',
  {
    id: uuid('id').primaryKey(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id),
    matchType: text('match_type', { enum: RULE_MATCH_TYPES }).notNull(),
    /** `normalizeRulePattern` (só `[A-Z0-9 ]`). */
    pattern: text('pattern').notNull(),
    sign: text('sign', { enum: RULE_SIGNS }),
    accountKind: text('account_kind', { enum: ['checking', 'credit_card'] as const }),
    priority: integer('priority').notNull().default(100),
    ...audited,
  },
  (t) => [
    check(
      'category_rules_match_type_check',
      sql`${t.matchType} in ('equals', 'prefix', 'contains')`,
    ),
    check('category_rules_sign_check', sql`${t.sign} in ('negative', 'positive')`),
    check(
      'category_rules_account_kind_check',
      sql`${t.accountKind} in ('checking', 'credit_card')`,
    ),
    check('category_rules_pattern_len_check', sql`char_length(${t.pattern}) between 1 and 120`),
    uniqueIndex('category_rules_live_pattern_idx')
      .on(t.matchType, t.pattern, sql`coalesce(${t.sign}, '')`, sql`coalesce(${t.accountKind}, '')`)
      .where(sql`${t.deletedAt} is null`),
    index('category_rules_category_idx').on(t.categoryId),
  ],
);

/**
 * Entidade (estabelecimento, pessoa, órgão) com apelido do Yuri. `merged_into_id` aponta para a
 * entidade que absorveu esta num merge (esta vai para soft delete).
 */
export const merchants = pgTable(
  'merchants',
  {
    id: uuid('id').primaryKey(),
    displayName: text('display_name').notNull(),
    kind: text('kind', { enum: MERCHANT_KINDS }).notNull().default('unknown'),
    categoryId: uuid('category_id').references(() => categories.id),
    notes: text('notes'),
    isEssential: boolean('is_essential').notNull().default(false),
    mergedIntoId: uuid('merged_into_id').references((): AnyPgColumn => merchants.id),
    ...audited,
  },
  (t) => [
    check(
      'merchants_kind_check',
      sql`${t.kind} in ('business', 'person', 'government', 'unknown')`,
    ),
    check('merchants_display_name_len_check', sql`char_length(${t.displayName}) between 1 and 80`),
    check('merchants_notes_len_check', sql`char_length(${t.notes}) <= 500`),
    index('merchants_category_idx').on(t.categoryId),
  ],
);

/**
 * Grafia → entidade. `key` = chave do domínio (`merchantKey`: `PIX:<NOME>` ou a chave normalizada).
 * UNIQUE **sem** filtro de `deleted_at`: a chave apagada por undo volta na reimportação.
 */
export const merchantAliases = pgTable(
  'merchant_aliases',
  {
    id: uuid('id').primaryKey(),
    key: text('key').notNull(),
    merchantId: uuid('merchant_id')
      .notNull()
      .references(() => merchants.id),
    ...audited,
  },
  (t) => [
    unique('merchant_aliases_key_unique').on(t.key),
    check('merchant_aliases_key_len_check', sql`char_length(${t.key}) between 1 and 200`),
    index('merchant_aliases_merchant_idx').on(t.merchantId),
  ],
);

export type CategoryRow = typeof categories.$inferSelect;
export type CategoryRuleRow = typeof categoryRules.$inferSelect;
export type MerchantRow = typeof merchants.$inferSelect;
export type MerchantAliasRow = typeof merchantAliases.$inferSelect;
