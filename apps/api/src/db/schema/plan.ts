import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { categories, merchants } from './categories.ts';
import { accounts } from './ledger.ts';

/**
 * Plano, metas mensais e meta de guardar (Etapa 04, ADR 0016; migration 0007_plan). Todas
 * auditadas (`yufin_attach_audit`), com `version` e `deleted_at` (soft delete), UUIDv7 na app e em
 * `UNDOABLE_TABLES`.
 */

export const BUDGET_TARGET_TYPES = ['category', 'merchant'] as const;

const audited = {
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
};

/** Fase do plano guardada em `plans.phases`. */
export interface PlanPhaseJson {
  title: string;
  description: string;
  status: 'done' | 'current' | 'next';
}

/** Marco guardado em `savings_goals.milestones`. */
export interface MilestoneJson {
  cents: number;
  label: string;
}

/**
 * O plano financeiro: no máximo uma linha viva, editada inteira (`plan.update`). Texto puro. Os
 * tetos de tamanho repetem `PLAN_LIMITS` dos contratos (defesa em profundidade).
 */
export const plans = pgTable(
  'plans',
  {
    id: uuid('id').primaryKey(),
    title: text('title').notNull(),
    summary: text('summary').notNull().default(''),
    startedOn: date('started_on', { mode: 'string' }).notNull(),
    rules: jsonb('rules').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    phases: jsonb('phases').$type<PlanPhaseJson[]>().notNull().default(sql`'[]'::jsonb`),
    notes: text('notes'),
    ...audited,
  },
  (t) => [
    check('plans_title_len_check', sql`char_length(${t.title}) between 1 and 120`),
    check('plans_summary_len_check', sql`char_length(${t.summary}) <= 2000`),
    check('plans_notes_len_check', sql`char_length(${t.notes}) <= 4000`),
    check(
      'plans_rules_check',
      sql`jsonb_typeof(${t.rules}) = 'array' and jsonb_array_length(${t.rules}) <= 20`,
    ),
    check(
      'plans_phases_check',
      sql`jsonb_typeof(${t.phases}) = 'array' and jsonb_array_length(${t.phases}) <= 12`,
    ),
    uniqueIndex('plans_single_live_idx').on(sql`(true)`).where(sql`${t.deletedAt} is null`),
  ],
);

/**
 * Teto mensal de gasto de uma categoria ou entidade, de `month_from` a `month_to` (AAAA-MM; nulo =
 * sem fim). Resolução do teto em vigor: `resolveBudgets` do domínio.
 */
export const budgets = pgTable(
  'budgets',
  {
    id: uuid('id').primaryKey(),
    targetType: text('target_type', { enum: BUDGET_TARGET_TYPES }).notNull(),
    categoryId: uuid('category_id').references(() => categories.id),
    merchantId: uuid('merchant_id').references(() => merchants.id),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    monthFrom: text('month_from').notNull(),
    monthTo: text('month_to'),
    notes: text('notes'),
    ...audited,
  },
  (t) => [
    check('budgets_target_type_check', sql`${t.targetType} in ('category', 'merchant')`),
    check(
      'budgets_target_check',
      sql`(${t.targetType} = 'category' and ${t.categoryId} is not null and ${t.merchantId} is null) or (${t.targetType} = 'merchant' and ${t.merchantId} is not null and ${t.categoryId} is null)`,
    ),
    check('budgets_amount_check', sql`${t.amountCents} between 0 and 100000000`),
    check('budgets_month_from_check', sql`${t.monthFrom} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check(
      'budgets_month_to_check',
      sql`${t.monthTo} is null or (${t.monthTo} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and ${t.monthTo} >= ${t.monthFrom})`,
    ),
    check('budgets_notes_len_check', sql`char_length(${t.notes}) <= 500`),
    index('budgets_category_idx').on(t.categoryId).where(sql`${t.deletedAt} is null`),
    index('budgets_merchant_idx').on(t.merchantId).where(sql`${t.deletedAt} is null`),
  ],
);

/** Meta de guardar de uma conta `savings` (a Caixinha). Uma meta viva por conta. */
export const savingsGoals = pgTable(
  'savings_goals',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id),
    targetCents: bigint('target_cents', { mode: 'number' }).notNull(),
    targetDate: date('target_date', { mode: 'string' }),
    milestones: jsonb('milestones').$type<MilestoneJson[]>().notNull().default(sql`'[]'::jsonb`),
    ...audited,
  },
  (t) => [
    check('savings_goals_name_len_check', sql`char_length(${t.name}) between 1 and 80`),
    check('savings_goals_target_check', sql`${t.targetCents} > 0`),
    check(
      'savings_goals_milestones_check',
      sql`jsonb_typeof(${t.milestones}) = 'array' and jsonb_array_length(${t.milestones}) <= 12`,
    ),
    uniqueIndex('savings_goals_live_account_idx')
      .on(t.accountId)
      .where(sql`${t.deletedAt} is null`),
  ],
);

export type PlanRow = typeof plans.$inferSelect;
export type BudgetRow = typeof budgets.$inferSelect;
export type SavingsGoalRow = typeof savingsGoals.$inferSelect;
