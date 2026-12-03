import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { endpoints, InvoiceDetailSchema } from '@yufin/contracts';
import { createYufinMcp } from '@yufin/mcp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInternalApiClient } from '../src/http/internal-caller.ts';
import { nubankFixture } from './helpers/fixtures.ts';
import { createTestApp, type TestApp } from './helpers/test-app.ts';

// Fechamento do Marco A: tools do livro-razão pelo client MCP oficial em memória, ligadas à API
// real (caller interno `mcp` → inject → PGlite). Os detalhes de cada tool (tradução de filtros,
// saneamento, recusas sem chamar a API) estão em packages/mcp/test/ledger-tools.test.ts com API
// falsa; aqui só o fio ponta a ponta. Fixtures sintéticas apenas.

let t: TestApp;
let client: Client;

beforeAll(async () => {
  t = await createTestApp();
  const server = createYufinMcp({
    version: '0.0.0-test',
    api: createInternalApiClient(t.app, { channel: 'mcp', actor: 'claude-code#teste' }),
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'yufin-test', version: '0.0.0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
  // Liga a validação de structuredContent contra o outputSchema no Client (só vale p/ tools listadas).
  await client.listTools();
});
afterAll(async () => {
  await client.close();
  await t.close();
});

async function call(name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  return res as { isError?: boolean; structuredContent?: Record<string, unknown> };
}

async function ok<T = Record<string, unknown>>(name: string, args: Record<string, unknown>) {
  const res = await call(name, args);
  expect(res.isError, JSON.stringify(res.structuredContent)).toBeFalsy();
  return res.structuredContent as T;
}

interface FileOut {
  fileName: string;
  status: string;
  invoice: { id: string } | null;
  counts: { inserted: number; reconciled: number } | null;
  operationId: string | null;
  error: { code: string } | null;
}

describe('tools do livro-razão sobre a API real', () => {
  let invoiceId: string;
  let faturaOp: string;

  it('import_statements: vários arquivos; um inválido não aborta os outros', async () => {
    const out = await ok<{ files: FileOut[]; totals: Record<string, unknown> }>(
      'import_statements',
      {
        files: [
          { fileName: 'conta.csv', content: nubankFixture('conta.csv') },
          { fileName: 'planilha.csv', content: 'nome,valor\nfulano,10\n' },
          {
            fileName: 'fatura-fechada.csv',
            content: nubankFixture('fatura-fechada.csv'),
            dueDate: '2026-03-08',
          },
        ],
      },
    );
    expect(out.files.map((f) => f.status)).toEqual(['imported', 'error', 'imported']);
    expect(out.files[1]?.error?.code).toBe('IMPORT_FORMAT_UNKNOWN');
    expect(out.files[2]?.counts).toMatchObject({ inserted: 19, reconciled: 1 });
    expect(out.totals).toMatchObject({ files: 3, succeeded: 2, failed: 1 });
    invoiceId = out.files[2]?.invoice?.id as string;
    faturaOp = out.files[2]?.operationId as string;
    expect(invoiceId).toBeTruthy();

    // Auditoria com o canal da credencial.
    const api = createInternalApiClient(t.app, { channel: 'web', actor: 'yuri' });
    const ops = await api.call(endpoints.operationsList, { query: { action: 'imports.' } });
    expect(ops.items.map((o) => o.channel)).toEqual(['mcp', 'mcp']);
  });

  it('list_transactions: busca e filtro por fatura', async () => {
    const cafes = await ok<{ items: Array<{ amountCents: number }> }>('list_transactions', {
      invoiceId,
      search: 'cafe exemplo',
    });
    expect(cafes.items).toHaveLength(4);
    expect(cafes.items.every((tx) => tx.amountCents === -800)).toBe(true);
  });

  it('get_invoice: total = Σ composição, saída válida no contrato', async () => {
    const inv = InvoiceDetailSchema.parse(await ok('get_invoice', { invoiceId }));
    expect(inv).toMatchObject({
      id: invoiceId,
      dueDate: '2026-03-08',
      periodStart: '2026-02-01',
      periodEnd: '2026-02-28',
      transactionCount: 19,
    });
    const c = inv.composition;
    expect(
      c.purchasesCents + c.pixCreditCents + c.debtMovementCents + c.feesCents + c.refundsCents,
    ).toBe(inv.totalCents);
    expect(inv.totalCents).toBe(457_170);
    expect(c).toEqual({
      purchasesCents: 153_995,
      pixCreditCents: 276_000,
      debtMovementCents: 30_000,
      feesCents: 175,
      refundsCents: -3_000,
    });
  });

  it('undo_operation: prévia → expectedCount divergente não grava → expectedCount certo desfaz', async () => {
    const preview = await ok<{ affectedRows: number; canUndo: boolean; executed: boolean }>(
      'undo_operation',
      { operationId: faturaOp, dryRun: true },
    );
    expect(preview).toMatchObject({ canUndo: true, executed: false });
    expect(preview.affectedRows).toBeGreaterThan(19);

    const wrong = await call('undo_operation', {
      operationId: faturaOp,
      dryRun: false,
      expectedCount: preview.affectedRows + 1,
    });
    expect(wrong.isError).toBe(true);
    expect(JSON.stringify(wrong.structuredContent ?? wrong)).toContain('EXPECTED_COUNT_MISMATCH');
    expect((await ok<{ items: unknown[] }>('list_transactions', { invoiceId })).items).toHaveLength(
      19,
    );

    const done = await ok<{ executed: boolean; undoOperationId: string | null }>('undo_operation', {
      operationId: faturaOp,
      dryRun: false,
      expectedCount: preview.affectedRows,
    });
    expect(done.executed).toBe(true);
    expect(done.undoOperationId).not.toBeNull();
    expect((await ok<{ items: unknown[] }>('list_transactions', { invoiceId })).items).toHaveLength(
      0,
    );
  });
});
