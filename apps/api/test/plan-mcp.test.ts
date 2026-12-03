import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { endpoints } from '@yufin/contracts';
import { createYufinMcp } from '@yufin/mcp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInternalApiClient } from '../src/http/internal-caller.ts';
import { createTestApp, type TestApp } from './helpers/test-app.ts';

// Fechamento da Etapa 04: tools de plano, metas e Caixinha pelo client MCP oficial em memória,
// ligadas à API real (caller `mcp` → inject → PGlite). Tradução reais → centavos, saneamento e
// recusas sem chamar a API estão em packages/mcp/test/plan-tools.test.ts (API falsa); aqui só o fio.
// Hoje (relógio fixo) = 2026-09-30. Dados fictícios.

const PLAN_TOOLS = [
  'get_plan',
  'update_plan',
  'get_plan_history',
  'list_budgets',
  'set_budget',
  'delete_budget',
  'get_budget_status',
  'get_savings_progress',
  'set_savings_goal',
  'set_account_balance',
];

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
});
afterAll(async () => {
  await client.close();
  await t.close();
});

async function ok<T = Record<string, unknown>>(name: string, args: Record<string, unknown>) {
  const res = (await client.callTool({ name, arguments: args })) as {
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
  };
  expect(res.isError, JSON.stringify(res)).toBeFalsy();
  return res.structuredContent as T;
}

describe('tools de plano, metas e Caixinha sobre a API real', () => {
  it('listTools: as 10 tools novas, com outputSchema de objeto', async () => {
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((tool) => [tool.name, tool]));
    for (const name of PLAN_TOOLS) {
      const tool = byName.get(name);
      expect(tool, name).toBeDefined();
      expect(tool?.inputSchema.type).toBe('object');
      expect(tool?.outputSchema?.type).toBe('object');
    }
  });

  it('set_budget → get_budget_status → update_plan → get_plan → undo_operation', async () => {
    const web = createInternalApiClient(t.app, { channel: 'web', actor: 'yuri' });
    const cats = (await web.call(endpoints.categoriesList, { query: {} })).items;
    const drinks = cats.find((c) => c.key === 'alimentacao.bebidas');
    expect(drinks).toBeDefined();

    const set = await ok<{
      budget: { amountCents: number; fromMonth: string };
      operationId: string;
    }>('set_budget', { categoryId: drinks?.id, amountReais: 285.5 });
    expect(set.budget).toMatchObject({ amountCents: 28_550, fromMonth: '2026-09' });

    const status = await ok<{
      month: string;
      counts: { total: number; ok: number };
      items: Array<{ spentCents: number; limitCents: number; status: string }>;
    }>('get_budget_status', {});
    expect(status.month).toBe('2026-09');
    expect(status.items).toEqual([
      expect.objectContaining({ spentCents: 0, limitCents: 28_550, status: 'ok' }),
    ]);
    // Etapa 06: os campos de "quanto ainda posso gastar" atravessam API real → MCP (hoje = dia 30/30).
    expect(status).toMatchObject({ freeTotalCents: 28_550, uncapped: [], uncategorizedCents: 0 });
    expect(status.items[0]).toMatchObject({
      committedCents: 0,
      newSpentCents: 0,
      daysLeft: 1,
      perDayCents: 28_550,
    });

    const plan = await ok<{ created: boolean; operationId: string }>('update_plan', {
      title: 'Plano fictício',
      summary: 'Resumo.\nSegunda linha.',
      startedOn: '2026-09-01',
      rules: ['Regra fictícia'],
      phases: [{ title: 'Fase 1', description: '', status: 'current' }],
      notes: null,
    });
    expect(plan.created).toBe(true);

    const got = await ok<{ plan: { title: string; summary: string; rules: string[] } | null }>(
      'get_plan',
      {},
    );
    expect(got.plan).toMatchObject({
      title: 'Plano fictício',
      summary: 'Resumo.\nSegunda linha.',
      rules: ['Regra fictícia'],
    });

    const preview = await ok<{ affectedRows: number }>('undo_operation', {
      operationId: plan.operationId,
      dryRun: true,
    });
    await ok('undo_operation', {
      operationId: plan.operationId,
      dryRun: false,
      expectedCount: preview.affectedRows,
    });
    expect((await ok<{ plan: unknown }>('get_plan', {})).plan).toBeNull();

    // auditoria com o canal da credencial
    const ops = await web.call(endpoints.operationsList, { query: { limit: 50 } });
    const mine = ops.items.filter((o) => o.action === 'budgets.set' || o.action === 'plan.update');
    expect(mine.map((o) => o.channel)).toEqual(['mcp', 'mcp']);
  });

  it('set_account_balance → get_savings_progress na Caixinha semeada pela migration', async () => {
    const accs = await ok<{ items: Array<{ id: string; kind: string }> }>('list_accounts', {});
    const savings = accs.items.find((a) => a.kind === 'savings');
    expect(savings).toBeDefined();
    await ok('set_savings_goal', {
      name: 'Colchão fictício',
      targetReais: 1000,
      milestones: [{ reais: 100, label: 'Primeiro marco' }],
    });
    await ok('set_account_balance', { accountId: savings?.id, balanceReais: 150 });
    const progress = await ok<{ items: Array<{ progress: Record<string, unknown> }> }>(
      'get_savings_progress',
      {},
    );
    expect(progress.items[0]?.progress).toMatchObject({ balanceCents: 15_000 });
  });
});
