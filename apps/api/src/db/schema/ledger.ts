import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { CATEGORY_SOURCES, categories, categoryRules, merchants } from './categories.ts';
import { operations } from './system.ts';

/**
 * Livro-razão (ADR 0012, migration 0005_ledger). Todas as tabelas: UUIDv7 gerado na app, centavos
 * em `bigint` (`mode: 'number'`), datas civis em `date` (`mode: 'string'`), `version` (concorrência
 * otimista; o undo incrementa), `deleted_at` (soft delete) e `yufin_attach_audit`.
 */

export const ACCOUNT_KINDS = ['checking', 'credit_card', 'savings'] as const;
export const CYCLE_STRATEGIES = ['calendarMonth', 'dueMinusDays'] as const;
export const TRANSACTION_KINDS = ['regular', 'transfer', 'debt_movement'] as const;
/** ADR 0013 (nomes do pedido da etapa: `import_replaced` = linha que sumiu da fatura reexportada). */
export const DELETED_REASONS = ['user', 'import_replaced', 'undo'] as const;
/** `pluggy` = lote de uma sincronização automática (Etapa 05, ADR 0017). */
export const IMPORT_FORMATS = ['nubank_card_csv', 'nubank_account_csv', 'ofx', 'pluggy'] as const;
export const BALANCE_SOURCES = ['ofx_ledgerbal', 'manual', 'pluggy'] as const;
/** Origem externa de um lançamento (ADR 0017). */
export const EXTERNAL_SOURCES = ['pluggy'] as const;

const audited = {
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
};

/** Conta corrente e cartão. Ciclo e vencimento só no cartão. Criadas na 1ª importação. */
export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind', { enum: ACCOUNT_KINDS }).notNull(),
    name: text('name').notNull(),
    institution: text('institution').notNull().default('nubank'),
    isPrimary: boolean('is_primary').notNull().default(false),
    cycleStrategy: text('cycle_strategy', { enum: CYCLE_STRATEGIES }),
    /** `dueMinusDays`: dias antes do vencimento em que a fatura fecha. */
    cycleDays: integer('cycle_days'),
    dueDay: integer('due_day'),
    creditLimitCents: bigint('credit_limit_cents', { mode: 'number' }),
    ...audited,
  },
  (t) => [
    check('accounts_kind_check', sql`${t.kind} in ('checking', 'credit_card', 'savings')`),
    check(
      'accounts_cycle_strategy_check',
      sql`${t.cycleStrategy} in ('calendarMonth', 'dueMinusDays')`,
    ),
    check('accounts_due_day_check', sql`${t.dueDay} between 1 and 28`),
    check('accounts_cycle_days_check', sql`${t.cycleDays} between 1 and 20`),
    check('accounts_credit_limit_check', sql`${t.creditLimitCents} >= 0`),
    check(
      'accounts_card_fields_check',
      sql`${t.kind} = 'credit_card' or (${t.cycleStrategy} is null and ${t.cycleDays} is null and ${t.dueDay} is null and ${t.creditLimitCents} is null)`,
    ),
    check('accounts_name_len_check', sql`char_length(${t.name}) between 1 and 80`),
    uniqueIndex('accounts_primary_per_kind_idx')
      .on(t.kind)
      .where(sql`${t.isPrimary} and ${t.deletedAt} is null`),
  ],
);

/** Fatura = (cartão, vencimento). Sem status nem total em coluna (derivados na leitura). */
export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    dueDate: date('due_date', { mode: 'string' }).notNull(),
    periodStart: date('period_start', { mode: 'string' }).notNull(),
    periodEnd: date('period_end', { mode: 'string' }).notNull(),
    ...audited,
  },
  (t) => [
    unique('invoices_account_due_unique').on(t.accountId, t.dueDate),
    check('invoices_period_check', sql`${t.periodStart} <= ${t.periodEnd}`),
  ],
);

/** Um arquivo importado (o conteúdo não é guardado; só o sha256, contagens e avisos). */
export const importBatches = pgTable(
  'import_batches',
  {
    id: uuid('id').primaryKey(),
    operationId: uuid('operation_id')
      .notNull()
      .references(() => operations.id),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    invoiceId: uuid('invoice_id').references(() => invoices.id),
    fileName: text('file_name').notNull(),
    format: text('format', { enum: IMPORT_FORMATS }).notNull(),
    contentSha256: text('content_sha256').notNull(),
    entries: integer('entries').notNull(),
    sumCents: bigint('sum_cents', { mode: 'number' }).notNull(),
    firstDate: date('first_date', { mode: 'string' }),
    lastDate: date('last_date', { mode: 'string' }),
    /** `ImportCounts` dos contratos. */
    counts: jsonb('counts').notNull(),
    /** `ImportWarning[]` dos contratos. */
    warnings: jsonb('warnings').notNull(),
    ...audited,
  },
  (t) => [
    check(
      'import_batches_format_check',
      sql`${t.format} in ('nubank_card_csv', 'nubank_account_csv', 'ofx', 'pluggy')`,
    ),
    index('import_batches_created_idx').on(t.createdAt, t.id),
    index('import_batches_account_idx').on(t.accountId, t.createdAt),
  ],
);

/**
 * Lançamento (ADR 0012). Sinal pelo ADR 0007. UNIQUE `(account_id, idempotency_key)` **sem**
 * filtro de `deleted_at` (ADR 0013): a linha que reaparece é restaurada, não duplicada.
 */
export const transactions = pgTable(
  'transactions',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    invoiceId: uuid('invoice_id').references(() => invoices.id),
    importBatchId: uuid('import_batch_id').references(() => importBatches.id),
    date: date('date', { mode: 'string' }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    /** Texto bruto do extrato (dado não confiável). */
    descriptionRaw: text('description_raw').notNull(),
    /** `normalizeDescription` do domínio (busca e regras). */
    descriptionNorm: text('description_norm').notNull(),
    kind: text('kind', { enum: TRANSACTION_KINDS }).notNull().default('regular'),
    transferId: uuid('transfer_id'),
    lineClass: text('line_class'),
    installmentNumber: integer('installment_number'),
    installmentCount: integer('installment_count'),
    relatedTransactionId: uuid('related_transaction_id').references(
      (): AnyPgColumn => transactions.id,
    ),
    /** `v1:[...]` (ADR 0013); nula em lançamento manual. */
    idempotencyKey: text('idempotency_key'),
    notes: text('notes'),
    /** Entidade (migration 0006); resolvida na importação pela chave do domínio. */
    merchantId: uuid('merchant_id').references(() => merchants.id),
    /** Categoria efetiva, denormalizada (precedência em `services/categorization.ts`). */
    categoryId: uuid('category_id').references(() => categories.id),
    categorySource: text('category_source', { enum: CATEGORY_SOURCES }),
    categoryRuleId: uuid('category_rule_id').references(() => categoryRules.id),
    /** Origem externa (`pluggy`) e id do lançamento lá (ADR 0017); nulos em linha só de arquivo. */
    externalSource: text('external_source', { enum: EXTERNAL_SOURCES }),
    externalId: text('external_id'),
    ...audited,
    deletedReason: text('deleted_reason', { enum: DELETED_REASONS }),
  },
  (t) => [
    unique('transactions_account_key_unique').on(t.accountId, t.idempotencyKey),
    // Sem filtro de `deleted_at` (ADR 0017, mesma regra do ADR 0013).
    uniqueIndex('transactions_account_external_unique')
      .on(t.accountId, t.externalSource, t.externalId)
      .where(sql`${t.externalId} is not null`),
    check('transactions_external_source_check', sql`${t.externalSource} in ('pluggy')`),
    check(
      'transactions_external_consistency_check',
      sql`(${t.externalSource} is null) = (${t.externalId} is null)`,
    ),
    check('transactions_external_id_len_check', sql`char_length(${t.externalId}) <= 200`),
    check('transactions_kind_check', sql`${t.kind} in ('regular', 'transfer', 'debt_movement')`),
    check(
      'transactions_deleted_reason_check',
      sql`${t.deletedReason} in ('user', 'import_replaced', 'undo')`,
    ),
    check(
      'transactions_deleted_consistency_check',
      sql`(${t.deletedAt} is null) = (${t.deletedReason} is null)`,
    ),
    check(
      'transactions_transfer_kind_check',
      sql`${t.transferId} is null or ${t.kind} = 'transfer'`,
    ),
    check(
      'transactions_installment_check',
      sql`(${t.installmentNumber} is null and ${t.installmentCount} is null) or (${t.installmentNumber} between 1 and ${t.installmentCount})`,
    ),
    check('transactions_notes_len_check', sql`char_length(${t.notes}) <= 500`),
    check(
      'transactions_category_source_check',
      sql`${t.categorySource} in ('manual', 'system', 'merchant', 'rule')`,
    ),
    check(
      'transactions_category_consistency_check',
      sql`(${t.categoryId} is null) = (${t.categorySource} is null)`,
    ),
    check(
      'transactions_category_rule_check',
      sql`${t.categoryRuleId} is null or ${t.categorySource} = 'rule'`,
    ),
    index('transactions_category_idx').on(t.categoryId).where(sql`${t.deletedAt} is null`),
    index('transactions_merchant_idx').on(t.merchantId).where(sql`${t.deletedAt} is null`),
    index('transactions_account_date_idx')
      .on(t.accountId, t.date, t.id)
      .where(sql`${t.deletedAt} is null`),
    index('transactions_date_idx').on(t.date, t.id),
    index('transactions_invoice_idx').on(t.invoiceId).where(sql`${t.deletedAt} is null`),
    index('transactions_transfer_idx').on(t.transferId).where(sql`${t.deletedAt} is null`),
    index('transactions_import_batch_idx').on(t.importBatchId),
  ],
);

/** Âncora de saldo (ex.: `LEDGERBAL` do OFX). */
export const balanceSnapshots = pgTable(
  'balance_snapshots',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    asOf: date('as_of', { mode: 'string' }).notNull(),
    balanceCents: bigint('balance_cents', { mode: 'number' }).notNull(),
    source: text('source', { enum: BALANCE_SOURCES }).notNull(),
    importBatchId: uuid('import_batch_id').references(() => importBatches.id),
    ...audited,
  },
  (t) => [
    unique('balance_snapshots_account_date_source_unique').on(t.accountId, t.asOf, t.source),
    check(
      'balance_snapshots_source_check',
      sql`${t.source} in ('ofx_ledgerbal', 'manual', 'pluggy')`,
    ),
  ],
);

export type AccountRow = typeof accounts.$inferSelect;
export type InvoiceRow = typeof invoices.$inferSelect;
export type ImportBatchRow = typeof importBatches.$inferSelect;
export type TransactionRow = typeof transactions.$inferSelect;
export type BalanceSnapshotRow = typeof balanceSnapshots.$inferSelect;
