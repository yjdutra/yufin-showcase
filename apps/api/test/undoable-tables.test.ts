import { getTableColumns, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DbHandle } from '../src/db/client.ts';
import { UNDOABLE_TABLES } from '../src/services/undo.ts';
import { createTestDb } from './helpers/test-app.ts';

/**
 * ADR 0014: toda tabela com o trigger `audit_row` entra em `UNDOABLE_TABLES` (e vice-versa), com a
 * PK certa e as colunas que o undo usa (`deleted_at`, `version`). Uma tabela nova auditada sem
 * entrada aqui deixaria operações irreversíveis.
 */
let handle: DbHandle;

beforeAll(async () => {
  handle = await createTestDb();
});
afterAll(async () => {
  await handle.close();
});

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  return ((await handle.db.execute(query)) as unknown as { rows: T[] }).rows;
}

describe('UNDOABLE_TABLES', () => {
  it('é exatamente o conjunto de tabelas com trigger audit_row', async () => {
    const audited = await rows<{ relname: string }>(sql`
      select distinct c.relname
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and t.tgname = 'audit_row' and not t.tgisinternal
      order by c.relname`);
    expect(Object.keys(UNDOABLE_TABLES).sort()).toEqual(audited.map((r) => r.relname).sort());
  });

  it('cada entrada aponta para a PK real e tem deleted_at e version', async () => {
    for (const [name, { table, pk }] of Object.entries(UNDOABLE_TABLES)) {
      const [row] = await rows<{ column: string }>(sql`
        select a.attname as column
        from pg_index i
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
        where i.indrelid = ${name}::regclass and i.indisprimary`);
      expect({ name, pk: pk.name }).toEqual({ name, pk: row?.column });
      const cols = Object.values(getTableColumns(table)).map((c) => c.name);
      expect({ name, cols }).toEqual({
        name,
        cols: expect.arrayContaining(['deleted_at', 'version']),
      });
    }
  });
});
