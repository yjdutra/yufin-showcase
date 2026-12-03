import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const CHANNELS = ['web', 'mcp', 'cli', 'system'] as const;
export const AUDIT_ACTIONS = ['insert', 'update', 'delete'] as const;

/**
 * Uma linha por ação de negócio (ADR 0006). Id UUIDv7 gerado na app. Imutável (migration 0002):
 * DELETE, TRUNCATE e UPDATE levantam YF002, exceto definir `undone_by` uma única vez (NULL → id).
 */
export const operations = pgTable(
  'operations',
  {
    id: uuid('id').primaryKey(),
    channel: text('channel', { enum: CHANNELS }).notNull(),
    actor: text('actor').notNull(),
    action: text('action').notNull(),
    requestId: text('request_id'),
    undoOf: uuid('undo_of').references((): AnyPgColumn => operations.id),
    undoneBy: uuid('undone_by').references((): AnyPgColumn => operations.id),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('operations_channel_check', sql`${t.channel} in ('web', 'mcp', 'cli', 'system')`)],
);

/**
 * Preenchida exclusivamente pelo trigger `yufin_audit()` (migration 0001). Append-only: UPDATE,
 * DELETE e TRUNCATE levantam YF002.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    opId: uuid('op_id')
      .notNull()
      .references(() => operations.id),
    tableName: text('table_name').notNull(),
    rowId: text('row_id').notNull(),
    action: text('action', { enum: AUDIT_ACTIONS }).notNull(),
    before: jsonb('before'),
    after: jsonb('after'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('audit_log_action_check', sql`${t.action} in ('insert', 'update', 'delete')`),
    index('audit_log_op_id_idx').on(t.opId),
    index('audit_log_table_row_idx').on(t.tableName, t.rowId),
  ],
);

/** Configurações chave/valor. Primeira tabela auditada (pk `key`). */
export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  version: integer('version').notNull().default(1),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});
