import { Client, InMemoryTransport, type Tool } from '@modelcontextprotocol/client';
import { endpoints } from '@yufin/contracts';
import { createYufinMcp } from '@yufin/mcp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInternalApiClient } from '../src/http/internal-caller.ts';
import { nubankFixture } from './helpers/fixtures.ts';
import { createTestApp, type TestApp } from './helpers/test-app.ts';

// Fechamento do Marco B: o fluxo do Claude para organizar as finanças, pelo client MCP oficial em
// memória ligado à API real (caller `mcp` → inject → PGlite). Os detalhes de cada tool (saneamento,
// tradução de parâmetros) ficam em packages/mcp/test com API falsa; aqui só o fio ponta a ponta.
// Os testes são uma sequência sobre o mesmo banco. Fixtures sintéticas apenas.

let t: TestApp;
let client: Client;
let tools: Tool[];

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
  // O Client só valida structuredContent contra o outputSchema das tools que já listou: sem isto,
  // uma saída fora do schema (ex.: campo a mais) passa despercebida aqui e quebra no Claude Code.
  tools = (await client.listTools()).tools;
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

interface MerchantOut {
  id: string;
  displayName: string;
  category: { id: string; label: string } | null;
  uncategorizedCount: number;
  totalCents: number;
}
interface CategoryOut {
  id: string;
  key: string | null;
  label: string;
  assignable: boolean;
}
interface TxOut {
  id: string;
  description: string;
  merchant: { id: string; displayName: string } | null;
  category: { id: string; label: string } | null;
  categorySource: string | null;
}

describe('organizar finanças pelo MCP', () => {
  let categories: CategoryOut[];
  const cat = (key: string) => {
    const found = categories.find((c) => c.key === key);
    if (!found) throw new Error(key);
    return found;
  };

  beforeAll(async () => {
    await ok('import_statements', {
      files: [
        { fileName: 'conta.csv', content: nubankFixture('conta.csv') },
        {
          fileName: 'fatura-fechada.csv',
          content: nubankFixture('fatura-fechada.csv'),
          dueDate: '2026-03-08',
        },
      ],
    });
    categories = (await ok<{ items: CategoryOut[] }>('list_categories', {})).items;
  });

  it('o prompt organizar_financas está listado e aceita o mês', async () => {
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toContain('organizar_financas');
    const prompt = await client.getPrompt({
      name: 'organizar_financas',
      arguments: { month: '2026-02' },
    });
    expect(prompt.messages[0]?.content).toMatchObject({ type: 'text' });
    expect(JSON.stringify(prompt.messages)).toContain('2026-02');
  });

  it('list_categories marca transferência como não atribuível', () => {
    expect(cat('alimentacao.padaria_lanches')).toMatchObject({
      assignable: true,
      label: 'Alimentação › Padaria e lanches',
    });
    expect(cat('transferencia.pix_credito').assignable).toBe(false);
  });

  it('list_merchants{uncategorized} → bulk_update_merchants (dryRun, depois real) → get_monthly_summary', async () => {
    const pending = (await ok<{ items: MerchantOut[] }>('list_merchants', { uncategorized: true }))
      .items;
    expect(pending.length).toBeGreaterThan(0);
    // Ordem por |total| decrescente (Fulano de Tal: Pix recebido 8.000 − enviado 1.000).
    const totals = pending.map((m) => Math.abs(m.totalCents));
    expect(totals).toEqual([...totals].sort((a, b) => b - a));
    expect(pending[0]?.displayName).toBe('Fulano de Tal');
    const loja = pending.find((m) => m.displayName === 'Loja Fulano') as MerchantOut;
    const cafe = pending.find((m) => m.displayName === 'Cafe Exemplo') as MerchantOut;
    expect(cafe.uncategorizedCount).toBe(4);

    const items = [
      {
        merchantId: loja.id,
        displayName: 'Loja de eletrônicos',
        categoryId: cat('compras.eletronicos').id,
      },
      { merchantId: cafe.id, categoryId: cat('alimentacao.padaria_lanches').id },
    ];
    const preview = await ok<{ dryRun: boolean; recategorized: number; operationId: null }>(
      'bulk_update_merchants',
      { items, dryRun: true },
    );
    expect(preview).toMatchObject({ dryRun: true, recategorized: 5, operationId: null });
    const still = (await ok<{ items: MerchantOut[] }>('list_merchants', { uncategorized: true }))
      .items;
    expect(still.map((m) => m.id)).toEqual(pending.map((m) => m.id));

    const done = await ok<{ recategorized: number; operationId: string }>('bulk_update_merchants', {
      items,
      dryRun: false,
    });
    expect(done.recategorized).toBe(5);
    expect(done.operationId).toBeTruthy();
    const left = (await ok<{ items: MerchantOut[] }>('list_merchants', { uncategorized: true }))
      .items;
    expect(left.map((m) => m.id)).not.toContain(loja.id);
    expect(left.map((m) => m.id)).not.toContain(cafe.id);

    const summary = await ok<{
      expensesCents: number;
      expensesByCategory: Array<{ category: { label: string }; cents: number }>;
      uncategorized: { expensesCents: number };
      topMerchants: Array<{ merchant: { displayName: string }; cents: number }>;
    }>('get_monthly_summary', { month: '2026-02' });
    const groups = summary.expensesByCategory.reduce((s, g) => s + g.cents, 0);
    expect(groups + summary.uncategorized.expensesCents).toBe(summary.expensesCents);
    expect(summary.expensesCents).toBe(265_171);
    expect(summary.expensesByCategory.find((g) => g.category.label === 'Compras')?.cents).toBe(
      123_456,
    );
    expect(summary.topMerchants[0]?.merchant.displayName).toBe('Loja de eletrônicos');
  });

  it('merge_merchants: dryRun não grava; real move as grafias e os lançamentos', async () => {
    const all = (await ok<{ items: MerchantOut[] }>('list_merchants', {})).items;
    const target = all.find((m) => m.displayName === 'Loja Parcelada Exemplo') as MerchantOut;
    const source = all.find((m) => m.displayName === 'Outra Loja Exemplo') as MerchantOut;
    const args = { targetId: target.id, sourceIds: [source.id] };

    const preview = await ok<{ operationId: string | null; transactionsMoved: number }>(
      'merge_merchants',
      { ...args, dryRun: true },
    );
    expect(preview).toMatchObject({ operationId: null, transactionsMoved: 1 });
    expect((await ok<{ items: MerchantOut[] }>('list_merchants', {})).items).toHaveLength(
      all.length,
    );

    const done = await ok<{ merchant: { aliases: string[] }; aliasesMoved: number }>(
      'merge_merchants',
      { ...args, dryRun: false },
    );
    expect(done.aliasesMoved).toBe(1);
    expect(done.merchant.aliases.sort()).toEqual(['LOJA PARCELADA EXEMPLO', 'OUTRA LOJA EXEMPLO']);
    const txs = (await ok<{ items: TxOut[] }>('list_transactions', { merchantId: target.id }))
      .items;
    expect(txs).toHaveLength(2);
    expect((await ok<{ items: MerchantOut[] }>('list_merchants', {})).items).toHaveLength(
      all.length - 1,
    );
  });

  it('categorize_transactions: manual num lançamento; transferência é recusada', async () => {
    const [padaria] = (
      await ok<{ items: TxOut[] }>('list_transactions', { search: 'padaria exemplo' })
    ).items;
    const res = await ok<{ changed: number; transactions: TxOut[]; operationId: string }>(
      'categorize_transactions',
      {
        items: [
          { transactionIds: [padaria?.id], categoryId: cat('alimentacao.padaria_lanches').id },
        ],
      },
    );
    expect(res.changed).toBe(1);
    expect(res.transactions[0]).toMatchObject({
      categorySource: 'manual',
      category: { label: 'Alimentação › Padaria e lanches' },
      merchant: { displayName: 'Padaria Exemplo' },
    });

    const [pix] = (await ok<{ items: TxOut[] }>('list_transactions', { search: 'pix no credito' }))
      .items;
    const refused = await call('categorize_transactions', {
      items: [{ transactionIds: [pix?.id], categoryId: cat('compras.diversos').id }],
    });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.structuredContent)).toContain('CATEGORIZE_INVALID');

    // Toda mutação pelo MCP fica auditada com o canal mcp (fora os seeds das migrations:
    // categories.seed e accounts.seedSavings, a Caixinha da 0007).
    const api = createInternalApiClient(t.app, { channel: 'web', actor: 'yuri' });
    const ops = (await api.call(endpoints.operationsList, { query: { limit: 200 } })).items;
    const SEEDS = new Set(['categories.seed', 'accounts.seedSavings']);
    const mine = ops.filter((o) => !SEEDS.has(o.action));
    expect(mine.map((o) => o.action)).toEqual(
      expect.arrayContaining([
        'merchants.bulkUpdate',
        'merchants.merge',
        'transactions.categorize',
      ]),
    );
    expect(new Set(mine.map((o) => o.channel))).toEqual(new Set(['mcp']));
  });
  it('demais tools novas: 1 chamada feliz cada, com saída válida', async () => {
    const [anyMerchant] = (await ok<{ items: MerchantOut[] }>('list_merchants', { limit: 1 }))
      .items;
    const detail = await ok<{ merchant: { id: string }; recentTransactions: unknown[] }>(
      'get_merchant',
      { merchantId: anyMerchant?.id },
    );
    expect(detail.merchant.id).toBe(anyMerchant?.id);
    expect(detail.recentTransactions.length).toBeGreaterThan(0);
    const updated = await ok<{ merchant: { notes: string | null }; operationId: string }>(
      'update_merchant',
      { merchantId: anyMerchant?.id, notes: 'nota de teste' },
    );
    expect(updated.merchant.notes).toBe('nota de teste');

    const created = await ok<{ category: CategoryOut & { id: string } }>('create_category', {
      name: 'Marmita da esquina',
      parentId: cat('alimentacao').id,
    });
    expect(created.category.label).toBe('Alimentação › Marmita da esquina');
    const renamed = await ok<{ category: CategoryOut }>('update_category', {
      categoryId: created.category.id,
      name: 'Marmita',
    });
    expect(renamed.category.label).toBe('Alimentação › Marmita');
    const deleted = await ok<{ transactionsAffected: number }>('delete_category', {
      categoryId: created.category.id,
    });
    expect(deleted.transactionsAffected).toBe(0);

    const { rule } = await ok<{ rule: { id: string; pattern: string } }>('upsert_category_rule', {
      categoryId: cat('contas.digitais').id,
      matchType: 'equals',
      pattern: 'Servico Nuvem Exemplo',
    });
    expect(rule.pattern).toBe('SERVICO NUVEM EXEMPLO');
    expect(
      (await ok<{ items: Array<{ id: string }> }>('list_category_rules', {})).items.map(
        (r) => r.id,
      ),
    ).toContain(rule.id);
    await ok('update_category_rule', { ruleId: rule.id, priority: 10 });
    const preview = await ok<{ changed: number }>('apply_category_rules', { dryRun: true });
    expect(preview.changed).toBe(1);
    const applied = await ok<{ changed: number; operationId: string }>('apply_category_rules', {
      dryRun: false,
      expectedCount: preview.changed,
    });
    expect(applied.changed).toBe(1);
    await ok('delete_category_rule', { ruleId: rule.id });

    const overview = await ok<{ months: Array<{ month: string; expensesCents: number }> }>(
      'get_overview',
      { months: 2, until: '2026-02' },
    );
    expect(overview.months.map((m) => m.month)).toEqual(['2026-01', '2026-02']);
    const pix = await ok<{ costCents: number; items: unknown[] | null }>('get_pix_credit_cost', {
      month: '2026-02',
      detail: true,
    });
    expect(pix.costCents).toBe(14_000);
    expect(pix.items).toHaveLength(1);
  });
});

describe('get_pix_credit_cost: saída válida contra o outputSchema', () => {
  interface SchemaNode {
    type?: string;
    properties?: Record<string, SchemaNode>;
    items?: SchemaNode;
    anyOf?: SchemaNode[];
    additionalProperties?: boolean;
  }
  const outputSchema = (): SchemaNode => {
    const tool = tools.find((x) => x.name === 'get_pix_credit_cost');
    expect(tool?.outputSchema).toBeDefined();
    return tool?.outputSchema as SchemaNode;
  };
  const prop = (s: SchemaNode, key: string): SchemaNode => s.properties?.[key] ?? {};
  /** Esquema dos itens de um array (direto ou dentro de `anyOf` com null). */
  const itemsOf = (s: SchemaNode): SchemaNode =>
    (s.anyOf?.find((x) => x.type === 'array') ?? s).items ?? {};
  const expectWithin = (obj: object, schema: SchemaNode) => {
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(obj).filter((k) => !(k in (schema.properties ?? {})))).toEqual([]);
  };

  // Dupla checagem: o Client já recusa a saída inválida (ProtocolError) porque listou as tools no
  // beforeAll; aqui também conferimos as chaves contra o JSON Schema publicado.
  it('from/to com detail:true e detail:false', async () => {
    const schema = outputSchema();

    const full = await ok<{
      costCents: number;
      byPayee: Array<Record<string, unknown>>;
      items: Array<Record<string, unknown>> | null;
      unmatched: object;
      assumptions: string[];
    }>('get_pix_credit_cost', { from: '2026-02-01', to: '2026-02-28', detail: true });
    expect(full.costCents).toBe(14_000);
    expect(full.byPayee.length).toBeGreaterThan(0);
    expect(full.items?.length).toBeGreaterThan(0);
    expect(full.assumptions.length).toBeGreaterThan(0);
    expectWithin(full, schema);
    expectWithin(full.unmatched, prop(schema, 'unmatched'));
    for (const p of full.byPayee) {
      expect(p.source).toBe('pix_credit');
      expectWithin(p, itemsOf(prop(schema, 'byPayee')));
    }
    for (const i of full.items ?? []) {
      expect(i.source).toBe('pix_credit');
      expect(i.firstCardDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expectWithin(i, itemsOf(prop(schema, 'items')));
    }

    const lean = await ok<{ byPayee: unknown[]; items: unknown }>('get_pix_credit_cost', {
      from: '2026-02-01',
      to: '2026-02-28',
    });
    expect(lean.items).toBeNull();
    expect(lean.byPayee).toEqual(full.byPayee);
  });
});
