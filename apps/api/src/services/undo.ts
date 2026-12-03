import {
  ApiError,
  LedgerErrorCode,
  type ListOperationsQuerySchema,
  type Operation,
  type OperationPage,
  type OperationRef,
  type TableChanges,
  type UndoResult,
} from '@yufin/contracts';
import { and, asc, desc, eq, exists, getTableColumns, inArray, like, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { z } from 'zod';
import type { Caller } from '../caller.ts';
import type { Db } from '../db/client.ts';
import {
  accounts,
  auditLog,
  balanceSnapshots,
  budgets,
  categories,
  categoryRules,
  importBatches,
  invoices,
  merchantAliases,
  merchants,
  operations,
  plans,
  savingsGoals,
  settings,
  transactions,
} from '../db/schema/index.ts';
import { withOperation } from '../db/with-operation.ts';
import { ErrorCode } from '../http/error-handler.ts';
import { decodeCursor, encodeCursor, escapeLike } from './cursor.ts';
import { notFound } from './ledger-read.ts';

export type ParsedListOperations = z.output<typeof ListOperationsQuerySchema>;

interface UndoableTable {
  table: PgTable;
  pk: PgColumn;
}

/**
 * Tabelas que o undo genérico pode tocar (ADR 0014), com a coluna da PK. Fechado: o nome da tabela
 * só entra no SQL como identificador vindo daqui. Toda tabela de negócio auditada entra nesta lista
 * na mesma migration que a cria (um teste compara com as tabelas que têm o trigger `audit_row`).
 */
export const UNDOABLE_TABLES: Readonly<Record<string, UndoableTable>> = Object.freeze({
  settings: { table: settings, pk: settings.key },
  accounts: { table: accounts, pk: accounts.id },
  invoices: { table: invoices, pk: invoices.id },
  import_batches: { table: importBatches, pk: importBatches.id },
  transactions: { table: transactions, pk: transactions.id },
  balance_snapshots: { table: balanceSnapshots, pk: balanceSnapshots.id },
  categories: { table: categories, pk: categories.id },
  category_rules: { table: categoryRules, pk: categoryRules.id },
  merchants: { table: merchants, pk: merchants.id },
  merchant_aliases: { table: merchantAliases, pk: merchantAliases.id },
  plans: { table: plans, pk: plans.id },
  budgets: { table: budgets, pk: budgets.id },
  savings_goals: { table: savingsGoals, pk: savingsGoals.id },
});

/**
 * Ações que nunca se desfazem: o seed da taxonomia (migration 0006) é a base de tudo; desfazê-lo
 * apagaria as categorias de sistema (e undo de undo não existe). O seed da conta Caixinha
 * (migration 0007) idem: metas e snapshots apontam para ela. O estado da sincronização com o
 * Pluggy (`sync.status`, ADR 0017) é registro técnico, não dado: desfazer a sincronização é
 * desfazer a `sync.run`.
 */
export const NON_UNDOABLE_ACTIONS: ReadonlySet<string> = new Set([
  'categories.seed',
  'accounts.seedSavings',
  'sync.status',
]);

interface AuditEntry {
  id: number;
  tableName: string;
  rowId: string;
  action: 'insert' | 'update' | 'delete';
  before: unknown;
}

class DryRunDone extends Error {
  readonly result: UndoResult;
  constructor(result: UndoResult) {
    super('dry run');
    this.result = result;
  }
}

/**
 * Desfaz a operação `targetId` (ADR 0014): numa transação, trava a operação (`FOR UPDATE`), lê o
 * `audit_log` em ordem reversa, recusa tabela fora de `UNDOABLE_TABLES`, devolve 409
 * `UNDO_CONFLICT` se uma operação posterior (não desfeita e que não é undo) tocou as mesmas linhas,
 * aplica o inverso (insert → soft delete; update → `before` via `jsonb_populate_record`) e grava
 * `undone_by`. `dryRun` faz as checagens e devolve o plano sem escrever.
 */
export async function undoOperation(
  db: Db,
  caller: Caller,
  targetId: string,
  dryRun: boolean,
): Promise<UndoResult> {
  // Antes da transação: `undo_of` tem FK para `operations`, então id inexistente daria erro de FK.
  const [exists_] = await db
    .select({ id: operations.id })
    .from(operations)
    .where(eq(operations.id, targetId));
  if (!exists_) throw notFound('Operação');
  try {
    const { result, operationId } = await withOperation(
      db,
      caller,
      { action: 'operations.undo', undoOf: targetId },
      async (tx, undoOpId) => {
        const { entries, reverted, blocking } = await inspect(tx, targetId, undoOpId);
        if (dryRun) {
          throw new DryRunDone({
            dryRun: true,
            operationId: targetId,
            undoOperationId: null,
            canUndo: blocking.length === 0,
            reverted,
            blockingOperations: blocking,
          });
        }
        if (blocking.length > 0) {
          throw new ApiError(
            409,
            LedgerErrorCode.UNDO_CONFLICT,
            'Operações posteriores tocaram as mesmas linhas: desfaça-as antes, da mais recente para a mais antiga.',
            { blockingOperations: blocking },
          );
        }
        await lockRows(tx, entries);
        for (const entry of entries) await revert(tx, entry);
        await markUndone(tx, targetId, undoOpId);
        return reverted;
      },
    );
    return {
      dryRun: false,
      operationId: targetId,
      undoOperationId: operationId,
      canUndo: true,
      reverted: result,
      blockingOperations: [],
    };
  } catch (err) {
    if (err instanceof DryRunDone) return err.result;
    throw err;
  }
}

async function inspect(
  tx: Db,
  targetId: string,
  undoOpId: string,
): Promise<{ entries: AuditEntry[]; reverted: TableChanges[]; blocking: OperationRef[] }> {
  const [target] = await tx
    .select()
    .from(operations)
    .where(eq(operations.id, targetId))
    .for('update');
  if (!target || target.id === undoOpId) throw notFound('Operação');
  if (target.undoneBy !== null) {
    throw new ApiError(409, LedgerErrorCode.ALREADY_UNDONE, 'Esta operação já foi desfeita.', {
      undoneBy: target.undoneBy,
    });
  }
  if (target.undoOf !== null) {
    throw notUndoable('Undo de undo não existe: para refazer, repita a ação (ex.: reimporte).');
  }
  if (NON_UNDOABLE_ACTIONS.has(target.action)) {
    throw notUndoable(`A ação ${target.action} não pode ser desfeita.`);
  }

  const entries: AuditEntry[] = await tx
    .select({
      id: auditLog.id,
      tableName: auditLog.tableName,
      rowId: auditLog.rowId,
      action: auditLog.action,
      before: auditLog.before,
    })
    .from(auditLog)
    .where(eq(auditLog.opId, targetId))
    .orderBy(desc(auditLog.id));
  if (entries.length === 0) throw notUndoable('A operação não alterou dados desfazíveis.');
  for (const e of entries) {
    if (!Object.hasOwn(UNDOABLE_TABLES, e.tableName)) {
      throw notUndoable(`A operação altera a tabela ${e.tableName}, que não pode ser desfeita.`);
    }
    if (e.action === 'delete') {
      throw notUndoable('A operação apagou linhas fisicamente; não há como desfazer.');
    }
  }

  const maxAuditId = entries[0]?.id ?? 0;
  const blockingRows = await tx
    .selectDistinct({
      id: operations.id,
      action: operations.action,
      channel: operations.channel,
      createdAt: operations.createdAt,
    })
    .from(auditLog)
    .innerJoin(operations, eq(operations.id, auditLog.opId))
    .where(
      and(
        sql`${auditLog.id} > ${maxAuditId}`,
        sql`${auditLog.opId} <> ${targetId}`,
        sql`${operations.undoneBy} is null`,
        sql`${operations.undoOf} is null`,
        sql`(${auditLog.tableName}, ${auditLog.rowId}) in (select ${auditLog.tableName}, ${auditLog.rowId} from ${auditLog} where ${auditLog.opId} = ${targetId})`,
      ),
    )
    .orderBy(desc(operations.createdAt), desc(operations.id));
  const blocking = blockingRows.map((o) => ({
    id: o.id,
    action: o.action,
    channel: o.channel,
    createdAt: o.createdAt.toISOString(),
  }));

  return { entries, reverted: tally(entries), blocking };
}

function tally(entries: ReadonlyArray<{ tableName: string; action: string }>): TableChanges[] {
  const by = new Map<string, TableChanges>();
  for (const e of entries) {
    const t = by.get(e.tableName) ?? { table: e.tableName, inserts: 0, updates: 0, deletes: 0 };
    if (e.action === 'insert') t.inserts++;
    else if (e.action === 'update') t.updates++;
    else t.deletes++;
    by.set(e.tableName, t);
  }
  return [...by.values()].sort((a, b) => a.table.localeCompare(b.table));
}

function notUndoable(message: string): ApiError {
  return new ApiError(409, LedgerErrorCode.NOT_UNDOABLE, message);
}

function undoable(tableName: string): UndoableTable {
  const t = UNDOABLE_TABLES[tableName];
  if (!t) throw notUndoable(`Tabela ${tableName} fora da lista de undo.`);
  return t;
}

/** Trava (`FOR UPDATE`) as linhas que serão revertidas, tabela a tabela. */
async function lockRows(tx: Db, entries: AuditEntry[]): Promise<void> {
  const byTable = new Map<string, Set<string>>();
  for (const e of entries) {
    const set = byTable.get(e.tableName) ?? new Set<string>();
    set.add(e.rowId);
    byTable.set(e.tableName, set);
  }
  for (const [name, ids] of byTable) {
    const { table, pk } = undoable(name);
    await tx
      .select({ pk })
      .from(table)
      .where(inArray(pk, [...ids]))
      .orderBy(asc(pk))
      .for('update');
  }
}

function columnNames(table: PgTable): Set<string> {
  return new Set(Object.values(getTableColumns(table)).map((c) => c.name));
}

async function revert(tx: Db, entry: AuditEntry): Promise<void> {
  const { table, pk } = undoable(entry.tableName);
  const cols = columnNames(table);
  const tbl = sql.identifier(entry.tableName);
  const pkCol = sql.identifier(pk.name);
  const bump = cols.has('version') ? sql`, "version" = "version" + 1` : sql``;

  if (entry.action === 'insert') {
    // Insert → soft delete (`deleted_reason = 'undo'` onde a coluna existe).
    const reason = cols.has('deleted_reason') ? sql`, "deleted_reason" = 'undo'` : sql``;
    await tx.execute(
      sql`update ${tbl} set "deleted_at" = now()${reason}${bump} where ${pkCol} = ${entry.rowId} and "deleted_at" is null`,
    );
    return;
  }

  // Update → restaura o `before`, só nas colunas presentes nele (coluna criada depois fica).
  const before = entry.before;
  if (before === null || typeof before !== 'object') return;
  const restore = Object.keys(before).filter(
    (k) => cols.has(k) && k !== pk.name && k !== 'version',
  );
  if (restore.length === 0) return;
  const target = sql.join(
    restore.map((c) => sql.identifier(c)),
    sql`, `,
  );
  const source = sql.join(
    restore.map((c) => sql`r.${sql.identifier(c)}`),
    sql`, `,
  );
  await tx.execute(
    sql`update ${tbl} set (${target}) = (select ${source} from jsonb_populate_record(null::${tbl}, ${JSON.stringify(before)}::jsonb) as r)${bump} where ${pkCol} = ${entry.rowId}`,
  );
}

async function markUndone(tx: Db, targetId: string, undoOpId: string): Promise<void> {
  try {
    await tx.update(operations).set({ undoneBy: undoOpId }).where(eq(operations.id, targetId));
  } catch (err) {
    // O trigger `operations_immutable` (migration 0002) recusa um 2º `undone_by` com YF002.
    if (pgCode(err) === 'YF002') {
      throw new ApiError(409, LedgerErrorCode.ALREADY_UNDONE, 'Esta operação já foi desfeita.');
    }
    throw err;
  }
}

function pgCode(err: unknown): string | undefined {
  // Drizzle 0.45 embrulha o erro do driver em `DrizzleQueryError` (código em `cause.code`).
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  const code = e?.cause?.code ?? e?.code;
  return typeof code === 'string' ? code : undefined;
}

// ---------------------------------------------------------------------------------------------
// Listagem

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Operações, da mais recente para a mais antiga (UUIDv7 ordena por tempo). */
export async function listOperations(db: Db, q: ParsedListOperations): Promise<OperationPage> {
  const where = [];
  if (q.channel !== undefined) where.push(eq(operations.channel, q.channel));
  if (q.action !== undefined) where.push(like(operations.action, `${escapeLike(q.action)}%`));
  if (!q.includeEmpty) {
    where.push(
      exists(db.select({ one: sql`1` }).from(auditLog).where(eq(auditLog.opId, operations.id))),
    );
  }
  if (q.cursor !== undefined) {
    const [id] = decodeCursor(q.cursor, 1) as [string];
    if (!UUID_RE.test(id)) throw new ApiError(400, ErrorCode.BAD_REQUEST, 'Cursor inválido.');
    where.push(sql`${operations.id} < ${id}`);
  }
  const rows = await db
    .select()
    .from(operations)
    .where(and(...where))
    .orderBy(desc(operations.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);

  const ids = page.map((r) => r.id);
  const changes =
    ids.length === 0
      ? []
      : await db
          .select({
            opId: auditLog.opId,
            tableName: auditLog.tableName,
            action: auditLog.action,
            n: sql<number>`count(*)::int`.mapWith(Number),
          })
          .from(auditLog)
          .where(inArray(auditLog.opId, ids))
          .groupBy(auditLog.opId, auditLog.tableName, auditLog.action);
  const changesBy = new Map<string, Array<{ tableName: string; action: string }>>();
  for (const c of changes) {
    const list = changesBy.get(c.opId) ?? [];
    for (let i = 0; i < c.n; i++) list.push({ tableName: c.tableName, action: c.action });
    changesBy.set(c.opId, list);
  }

  const last = page.at(-1);
  return {
    items: page.map((o): Operation => {
      const touched = changesBy.get(o.id) ?? [];
      return {
        id: o.id,
        channel: o.channel,
        actor: o.actor,
        action: o.action,
        createdAt: o.createdAt.toISOString(),
        undoOf: o.undoOf,
        undoneBy: o.undoneBy,
        changes: tally(touched),
        undoable:
          o.undoneBy === null &&
          o.undoOf === null &&
          !NON_UNDOABLE_ACTIONS.has(o.action) &&
          touched.length > 0 &&
          touched.every(
            (t) => Object.hasOwn(UNDOABLE_TABLES, t.tableName) && t.action !== 'delete',
          ),
      };
    }),
    nextCursor: rows.length > q.limit && last ? encodeCursor([last.id]) : null,
  };
}
