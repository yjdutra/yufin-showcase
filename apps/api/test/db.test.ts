import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Caller } from '../src/caller.ts';
import { type DbHandle, lockPgliteDir } from '../src/db/client.ts';
import { readMigrationState } from '../src/db/migrate.ts';
import { auditLog, operations, settings } from '../src/db/schema/index.ts';
import { withOperation } from '../src/db/with-operation.ts';
import { createTestDb, expectedMigrations } from './helpers/test-app.ts';

const caller: Caller = { channel: 'mcp', actor: 'claude-code#teste' };
/** Exceções à auditoria por trigger, cada uma com ADR (auth_sessions: ADR 0010). */
const UNAUDITED_TABLES = ['auth_sessions'];
let handle: DbHandle;

beforeAll(async () => {
  handle = await createTestDb();
});
afterAll(async () => {
  await handle.close();
});

/** Código SQLSTATE do erro do driver (o Drizzle embrulha em `DrizzleQueryError.cause`). */
function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e.cause?.code ?? e.code;
}

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  return ((await handle.db.execute(query)) as unknown as { rows: T[] }).rows;
}

describe('migrations do zero', () => {
  it('aplica todas as migrations do journal e cria as funções de auditoria', async () => {
    const expected = expectedMigrations();
    expect(expected.applied).toBeGreaterThanOrEqual(2);
    expect(await readMigrationState(handle)).toEqual(expected);
    const fns = await rows<{ proname: string }>(
      sql`select proname from pg_proc where proname like 'yufin_%' order by proname`,
    );
    expect(fns.map((f) => f.proname)).toEqual(
      expect.arrayContaining(['yufin_append_only', 'yufin_attach_audit', 'yufin_audit']),
    );
  });

  it('toda tabela de negócio do schema public tem os triggers audit_row e audit_truncate', async () => {
    const tables = await rows<{ relname: string; triggers: string[] }>(sql`
      select c.relname,
             coalesce(array_agg(t.tgname order by t.tgname)
                      filter (where t.tgname in ('audit_row', 'audit_truncate')), '{}') as triggers
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      left join pg_trigger t on t.tgrelid = c.oid and not t.tgisinternal
      where n.nspname = 'public' and c.relkind in ('r', 'p')
        and c.relname not in ('operations', 'audit_log')
        and c.relname not in (${sql.join(
          UNAUDITED_TABLES.map((t) => sql`${t}`),
          sql`, `,
        )})
      group by c.relname
      order by c.relname`);
    expect(tables.length).toBeGreaterThan(0);
    for (const table of tables) {
      expect(table).toEqual({ relname: table.relname, triggers: ['audit_row', 'audit_truncate'] });
    }
  });

  it('funções yufin_* fixam search_path e nenhuma é SECURITY DEFINER', async () => {
    const fns = await rows<{ proname: string; prosecdef: boolean; proconfig: string[] | null }>(
      sql`select proname, prosecdef, proconfig from pg_proc where proname like 'yufin\\_%' order by proname`,
    );
    expect(fns.length).toBeGreaterThanOrEqual(3);
    for (const fn of fns) {
      expect({ fn: fn.proname, secdef: fn.prosecdef, config: fn.proconfig }).toEqual({
        fn: fn.proname,
        secdef: false,
        config: ['search_path=public, pg_temp'],
      });
    }
  });
});

describe('withOperation e trigger de auditoria', () => {
  it('grava a operação com o caller e a auditoria de insert, update e delete', async () => {
    const created = await withOperation(handle.db, caller, { action: 'settings.set' }, (tx) =>
      tx.insert(settings).values({ key: 'audit.test', value: { a: 1 } }),
    );
    const updated = await withOperation(handle.db, caller, { action: 'settings.set' }, (tx) =>
      tx
        .update(settings)
        .set({ value: { a: 2 } })
        .where(eq(settings.key, 'audit.test')),
    );
    const noop = await withOperation(handle.db, caller, { action: 'settings.noop' }, (tx) =>
      tx
        .update(settings)
        .set({ value: { a: 2 } })
        .where(eq(settings.key, 'audit.test')),
    );
    const removed = await withOperation(handle.db, caller, { action: 'settings.delete' }, (tx) =>
      tx.delete(settings).where(eq(settings.key, 'audit.test')),
    );

    const [op] = await handle.db
      .select()
      .from(operations)
      .where(eq(operations.id, created.operationId));
    expect(op).toMatchObject({
      channel: 'mcp',
      actor: 'claude-code#teste',
      action: 'settings.set',
    });

    const audit = await handle.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.rowId, 'audit.test'))
      .orderBy(auditLog.id);
    expect(audit.map((a) => [a.opId, a.tableName, a.action])).toEqual([
      [created.operationId, 'settings', 'insert'],
      [updated.operationId, 'settings', 'update'],
      [removed.operationId, 'settings', 'delete'],
    ]);
    expect(audit.some((a) => a.opId === noop.operationId)).toBe(false); // UPDATE sem mudança
    expect(audit[1]?.before).toMatchObject({ value: { a: 1 } });
    expect(audit[1]?.after).toMatchObject({ value: { a: 2 } });
    expect(audit[2]?.after).toBeNull();
  });

  it('mutação fora de withOperation falha com YF001', async () => {
    const err = await handle.db
      .insert(settings)
      .values({ key: 'sem.operacao', value: 1 })
      .catch((e: unknown) => e);
    expect(pgCode(err)).toBe('YF001');
  });

  it('audit_log é append-only: UPDATE e DELETE falham com YF002', async () => {
    await withOperation(handle.db, caller, { action: 'settings.set' }, (tx) =>
      tx.insert(settings).values({ key: 'append.only', value: true }),
    );
    const upd = await handle.db
      .execute(sql`update audit_log set table_name = 'x' where row_id = 'append.only'`)
      .catch((e: unknown) => e);
    const del = await handle.db
      .execute(sql`delete from audit_log where row_id = 'append.only'`)
      .catch((e: unknown) => e);
    expect(pgCode(upd)).toBe('YF002');
    expect(pgCode(del)).toBe('YF002');
  });

  it('rollback não deixa operação órfã nem auditoria', async () => {
    const boom = new Error('falha no meio da operação');
    await expect(
      withOperation(handle.db, caller, { action: 'test.rollback' }, async (tx) => {
        await tx.insert(settings).values({ key: 'rollback.test', value: 1 });
        throw boom;
      }),
    ).rejects.toBe(boom);

    expect(
      await handle.db.select().from(operations).where(eq(operations.action, 'test.rollback')),
    ).toEqual([]);
    expect(
      await handle.db.select().from(settings).where(eq(settings.key, 'rollback.test')),
    ).toEqual([]);
    expect(
      await handle.db.select().from(auditLog).where(eq(auditLog.rowId, 'rollback.test')),
    ).toEqual([]);
  });

  it('o op_id é local à transação: não vaza para a próxima mutação', async () => {
    await withOperation(handle.db, caller, { action: 'settings.set' }, (tx) =>
      tx.insert(settings).values({ key: 'escopo.1', value: 1 }),
    );
    const err = await handle.db
      .insert(settings)
      .values({ key: 'escopo.2', value: 2 })
      .catch((e: unknown) => e);
    expect(pgCode(err)).toBe('YF001');
  });
});

describe('imutabilidade de operations e TRUNCATE', () => {
  // Desde a migration 0005 há FKs para `operations` (import_batches, …): o Postgres recusa
  // `truncate audit_log, operations` com 0A000 (tabela referenciada) antes do trigger YF002.
  // Qualquer um dos dois é recusa; o que importa é não truncar.
  it.each([
    ['audit_log', ['YF002']],
    ['audit_log, operations', ['YF002', '0A000']],
    ['operations cascade', ['YF002']],
    ['settings', ['YF001']],
  ])('TRUNCATE %s falha com %s', async (target, codes) => {
    await withOperation(handle.db, caller, { action: 'settings.set' }, (tx) =>
      tx
        .insert(settings)
        .values({ key: `truncate.${target}`, value: 1 })
        .onConflictDoNothing(),
    );
    const err = await handle.db.execute(sql.raw(`truncate ${target}`)).catch((e: unknown) => e);
    expect(codes).toContain(pgCode(err));
  });

  it('UPDATE de channel/actor e DELETE em operations falham com YF002', async () => {
    const { operationId } = await withOperation(
      handle.db,
      caller,
      { action: 'settings.set' },
      (tx) => tx.insert(settings).values({ key: 'imutavel', value: 1 }),
    );
    const forge = await handle.db
      .update(operations)
      .set({ channel: 'web', actor: 'forjado' })
      .where(eq(operations.id, operationId))
      .catch((e: unknown) => e);
    const remove = await handle.db
      .delete(operations)
      .where(eq(operations.id, operationId))
      .catch((e: unknown) => e);
    expect(pgCode(forge)).toBe('YF002');
    expect(pgCode(remove)).toBe('YF002');
  });

  it('undone_by é definido uma única vez (base do undo da Etapa 03)', async () => {
    const original = await withOperation(handle.db, caller, { action: 'settings.set' }, (tx) =>
      tx.insert(settings).values({ key: 'undo.base', value: 1 }),
    );
    const markUndone = (by: string) =>
      handle.db
        .update(operations)
        .set({ undoneBy: by })
        .where(eq(operations.id, original.operationId));

    const undo = await withOperation(
      handle.db,
      caller,
      { action: 'operation.undo', undoOf: original.operationId },
      async (tx, undoId) => {
        await tx
          .update(operations)
          .set({ undoneBy: undoId })
          .where(eq(operations.id, original.operationId));
      },
    );
    const [row] = await handle.db
      .select({ undoneBy: operations.undoneBy })
      .from(operations)
      .where(eq(operations.id, original.operationId));
    expect(row?.undoneBy).toBe(undo.operationId);

    const again = await markUndone(undo.operationId).catch((e: unknown) => e);
    expect(pgCode(again)).toBe('YF002');
  });
});

describe('lock do diretório PGlite', () => {
  let base: string;
  beforeAll(() => {
    base = mkdtempSync(join(tmpdir(), 'yufin-lock-'));
  });
  afterAll(() => {
    rmSync(base, { recursive: true, force: true });
  });

  it('grava o PID e libera o arquivo', () => {
    const dir = join(base, 'a');
    const release = lockPgliteDir(dir);
    expect(readFileSync(`${dir}.lock`, 'utf8')).toBe(String(process.pid));
    release();
    expect(existsSync(`${dir}.lock`)).toBe(false);
  });

  it('recusa quando outro processo vivo detém o lock', () => {
    const dir = join(base, 'b');
    writeFileSync(`${dir}.lock`, String(process.ppid));
    expect(() => lockPgliteDir(dir)).toThrow(/em uso pelo processo/);
    expect(readFileSync(`${dir}.lock`, 'utf8')).toBe(String(process.ppid));
  });

  it('toma o lock de processo morto', () => {
    const dir = join(base, 'c');
    const dead = spawnSync(process.execPath, ['-e', '']).pid;
    writeFileSync(`${dir}.lock`, String(dead));
    const release = lockPgliteDir(dir);
    expect(readFileSync(`${dir}.lock`, 'utf8')).toBe(String(process.pid));
    release();
  });
});
