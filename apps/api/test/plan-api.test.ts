import {
  type ApiClient,
  type Category,
  defineEndpoint,
  endpoints,
  type Transaction,
} from '@yufin/contracts';
import { isNotNull } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { DbHandle } from '../src/db/client.ts';
import { transactions } from '../src/db/schema/ledger.ts';
import { withOperation } from '../src/db/with-operation.ts';
import { createInternalApiClient } from '../src/http/internal-caller.ts';
import { UNDOABLE_TABLES } from '../src/services/undo.ts';
import { apiError, listAll, only } from './helpers/ledger.ts';
import { createTestApp, createTestDbFactory, type TestApp } from './helpers/test-app.ts';

// Fechamento da Etapa 04: plano, metas mensais e Caixinha pela API (inject → PGlite). A matriz de
// `resolveBudgets`, `budgetStatus`, `budgetSpentCents` e `savingsProgress` fica no domínio; aqui só
// o encaixe ponta a ponta, o undo e os números de um mês sintético conferidos à mão.
//
// Relógio fixo dos testes: hoje = 2026-09-30 (mês corrente 2026-09, dia 30 de 30).
// Dados 100% fictícios: dois extratos montados aqui, sem relação com extrato real.

const WEB = { channel: 'web', actor: 'yuri' } as const;

/** Conta corrente: receita em ago e set, aplicações (RDB/guardado) e um resgate na Caixinha. */
const CONTA = [
  'Data,Valor,Identificador,Descrição',
  '05/08/2026,4000.00,7f000000-0000-4000-8000-000000000001,Transferência recebida pelo Pix - EMPRESA FICTICIA LTDA - 12.345.678/0001-90 - BANCO EXEMPLO S.A. (0001) Agência: 1 Conta: 12345-6',
  '10/08/2026,-300.00,7f000000-0000-4000-8000-000000000002,Aplicação RDB',
  '05/09/2026,4000.00,7f000000-0000-4000-8000-000000000003,Transferência recebida pelo Pix - EMPRESA FICTICIA LTDA - 12.345.678/0001-90 - BANCO EXEMPLO S.A. (0001) Agência: 1 Conta: 12345-6',
  '10/09/2026,-200.00,7f000000-0000-4000-8000-000000000004,Dinheiro guardado',
  '15/09/2026,50.00,7f000000-0000-4000-8000-000000000005,Dinheiro resgatado',
  '',
].join('\n');

/** Fatura de setembro (vence 08/10): mercado 300 + 100, padaria 120. */
const FATURA_SET = [
  'date,title,amount',
  '2026-09-03,Mercado Ficticio,"300,00"',
  '2026-09-12,Padaria Ficticia,"120,00"',
  '2026-09-15,Mercado Ficticio,"100,00"',
  '',
].join('\n');

/** Fatura de agosto (vence 08/09): mercado 500. */
const FATURA_AGO = ['date,title,amount', '2026-08-10,Mercado Ficticio,"500,00"', ''].join('\n');

let factory: Awaited<ReturnType<typeof createTestDbFactory>>;
let db: DbHandle;
let t: TestApp;
let api: ApiClient;

beforeAll(async () => {
  factory = await createTestDbFactory({
    async seed(handle) {
      const seedApp = await createTestApp({ db: handle });
      const seedApi = createInternalApiClient(seedApp.app, WEB);
      await seedApi.call(endpoints.importsCreate, {
        body: { fileName: 'conta-plano.csv', content: CONTA },
      });
      await seedApi.call(endpoints.importsCreate, {
        body: { fileName: 'fatura-ago.csv', content: FATURA_AGO, dueDate: '2026-09-08' },
      });
      await seedApi.call(endpoints.importsCreate, {
        body: { fileName: 'fatura-set.csv', content: FATURA_SET, dueDate: '2026-10-08' },
      });
      await seedApp.app.close();
    },
  });
});
afterAll(async () => {
  await factory?.close();
});
beforeEach(async () => {
  db = await factory.next();
  t = await createTestApp({ db });
  api = createInternalApiClient(t.app, WEB);
});
afterEach(async () => {
  await t.close();
  await db.close();
});

// ---------------------------------------------------------------------------------------------

async function category(key: string): Promise<Category> {
  const items = (await api.call(endpoints.categoriesList, { query: {} })).items;
  const found = items.find((c) => c.key === key);
  if (!found) throw new Error(`categoria ${key} não está no seed`);
  return found;
}

async function txByText(text: string): Promise<Transaction[]> {
  return (await listAll(api)).filter((tx) => tx.description.includes(text));
}

async function merchantIdOf(text: string): Promise<string> {
  const [tx] = await txByText(text);
  const id = tx?.merchant?.id;
  if (!id) throw new Error(`lançamento "${text}" sem entidade`);
  return id;
}

/** Categoriza as entidades pela categoria padrão (o caminho que o Claude usa). */
async function categorizeMerchants(map: Record<string, string>) {
  const items = [];
  for (const [text, key] of Object.entries(map)) {
    items.push({ id: await merchantIdOf(text), categoryId: (await category(key)).id });
  }
  await api.call(endpoints.merchantsBulkUpdate, { body: { items } });
}

const undo = (id: string) => api.call(endpoints.operationsUndo, { params: { id }, body: {} });

async function savingsAccountId(): Promise<string> {
  const accs = (await api.call(endpoints.accountsList, {})).items;
  return only(accs.filter((a) => a.kind === 'savings')).id;
}

// ---------------------------------------------------------------------------------------------

describe('UNDOABLE_TABLES', () => {
  it('inclui as tabelas da Etapa 04 (o conjunto completo é conferido em undoable-tables)', () => {
    expect(Object.keys(UNDOABLE_TABLES)).toEqual(
      expect.arrayContaining(['plans', 'budgets', 'savings_goals']),
    );
  });
});

describe('plano', () => {
  it('get vazio → update cria → update substitui → undo volta à versão anterior → undo apaga', async () => {
    expect(await api.call(endpoints.planGet, {})).toEqual({ plan: null });

    const v1 = await api.call(endpoints.planUpdate, {
      body: {
        title: 'Plano fictício',
        summary: 'Sair do crédito em 12 meses.',
        startedOn: '2026-09-01',
        rules: ['Aluguel sai do débito'],
        phases: [{ title: 'Fase 1', description: 'Estancar', status: 'current' }],
        notes: null,
      },
    });
    expect(v1).toMatchObject({ created: true, dryRun: false });
    expect(v1.operationId).toBeTruthy();

    const v2 = await api.call(endpoints.planUpdate, {
      body: {
        title: 'Plano fictício v2',
        startedOn: '2026-09-01',
        rules: ['Aluguel sai do débito', 'Sem Pix no crédito'],
        phases: [
          { title: 'Fase 1', status: 'done' },
          { title: 'Fase 2', description: 'Guardar', status: 'current' },
        ],
        notes: 'linha 1\nlinha 2',
      },
    });
    expect(v2).toMatchObject({ created: false, plan: { id: v1.plan.id, summary: '' } });
    expect((await api.call(endpoints.planGet, {})).plan).toMatchObject({
      title: 'Plano fictício v2',
      rules: ['Aluguel sai do débito', 'Sem Pix no crédito'],
      notes: 'linha 1\nlinha 2',
    });

    await undo(v2.operationId as string);
    expect((await api.call(endpoints.planGet, {})).plan).toMatchObject({
      id: v1.plan.id,
      title: 'Plano fictício',
      summary: 'Sair do crédito em 12 meses.',
      rules: ['Aluguel sai do débito'],
      phases: [{ title: 'Fase 1', description: 'Estancar', status: 'current' }],
      notes: null,
    });

    await undo(v1.operationId as string);
    expect(await api.call(endpoints.planGet, {})).toEqual({ plan: null });
  });

  it('dryRun não grava; duas fases current → 400', async () => {
    const dry = await api.call(endpoints.planUpdate, {
      body: { title: 'Simulado', startedOn: '2026-09-01', dryRun: true },
    });
    expect(dry).toMatchObject({ dryRun: true, created: true, operationId: null });
    expect(await api.call(endpoints.planGet, {})).toEqual({ plan: null });

    // O client tipado barraria antes de enviar: mesmo caminho, corpo livre (a recusa é do servidor).
    const raw = defineEndpoint({ ...endpoints.planUpdate, body: z.unknown() });
    const err = await apiError(
      api.call(raw, {
        body: {
          title: 'Inválido',
          startedOn: '2026-09-01',
          phases: [
            { title: 'A', status: 'current' },
            { title: 'B', status: 'current' },
          ],
        },
      }),
    );
    expect({ status: err.status, code: err.code }).toEqual({ status: 400, code: 'VALIDATION' });
    expect(await api.call(endpoints.planGet, {})).toEqual({ plan: null });
  });
});

describe('metas: vigência e undo', () => {
  it('"a partir de" fecha a linha anterior; undo restaura a linha aberta e apaga a nova', async () => {
    const food = await category('alimentacao');
    const target = { type: 'category' as const, categoryId: food.id };

    const first = await api.call(endpoints.budgetsSet, {
      body: { target, amountCents: 60_000, fromMonth: '2026-08' },
    });
    expect(first).toMatchObject({ closed: [], replaced: [] });

    const second = await api.call(endpoints.budgetsSet, {
      body: { target, amountCents: 70_000, fromMonth: '2026-11' },
    });
    expect(second.closed).toEqual([
      expect.objectContaining({ id: first.budget.id, fromMonth: '2026-08', toMonth: '2026-10' }),
    ]);
    expect(second.budget).toMatchObject({
      fromMonth: '2026-11',
      toMonth: null,
      amountCents: 70_000,
    });

    const inForce = async (month: string) =>
      (await api.call(endpoints.budgetsList, { query: { month } })).items.map((b) => b.amountCents);
    expect(await inForce('2026-10')).toEqual([60_000]);
    expect(await inForce('2026-11')).toEqual([70_000]);

    await undo(second.operationId as string);
    const all = (await api.call(endpoints.budgetsList, { query: {} })).items;
    expect(all).toEqual([
      expect.objectContaining({ id: first.budget.id, amountCents: 60_000, toMonth: null }),
    ]);
    expect(await inForce('2026-11')).toEqual([60_000]);
  });

  it('"só neste mês" vale só no mês e tem precedência; mês seguinte volta à linha aberta', async () => {
    const food = await category('alimentacao');
    const target = { type: 'category' as const, categoryId: food.id };
    await api.call(endpoints.budgetsSet, {
      body: { target, amountCents: 60_000, fromMonth: '2026-08' },
    });
    const only12 = await api.call(endpoints.budgetsSet, {
      body: { target, amountCents: 90_000, fromMonth: '2026-12', onlyThisMonth: true },
    });
    expect(only12).toMatchObject({
      closed: [],
      replaced: [],
      budget: { fromMonth: '2026-12', toMonth: '2026-12' },
    });
    const inForce = async (month: string) =>
      (await api.call(endpoints.budgetsList, { query: { month } })).items.map((b) => b.amountCents);
    expect(await inForce('2026-11')).toEqual([60_000]);
    expect(await inForce('2026-12')).toEqual([90_000]);
    expect(await inForce('2027-01')).toEqual([60_000]);
  });

  // ADR 0016 §Decisão: "a partir de M ... apaga as **não pontuais** que começam em M ou depois".
  it('"a partir de" anterior a uma exceção de um mês preserva a exceção (ADR 0016)', async () => {
    const food = await category('alimentacao');
    const target = { type: 'category' as const, categoryId: food.id };
    await api.call(endpoints.budgetsSet, {
      body: { target, amountCents: 90_000, fromMonth: '2026-12', onlyThisMonth: true },
    });
    const res = await api.call(endpoints.budgetsSet, {
      body: { target, amountCents: 35_000, fromMonth: '2026-11' },
    });
    expect(res.replaced).toEqual([]);
    const dec = (await api.call(endpoints.budgetsList, { query: { month: '2026-12' } })).items;
    expect(dec.map((b) => b.amountCents)).toEqual([90_000]);
  });

  it('delete com fromMonth encerra; antes do início apaga; depois do fim → 400; id inexistente → 404', async () => {
    const food = await category('alimentacao');
    const { budget } = await api.call(endpoints.budgetsSet, {
      body: {
        target: { type: 'category', categoryId: food.id },
        amountCents: 60_000,
        fromMonth: '2026-08',
      },
    });

    const closed = await api.call(endpoints.budgetsDelete, {
      params: { id: budget.id },
      query: { fromMonth: '2026-11' },
    });
    expect(closed).toMatchObject({ deleted: false, budget: { toMonth: '2026-10' } });

    const late = await apiError(
      api.call(endpoints.budgetsDelete, {
        params: { id: budget.id },
        query: { fromMonth: '2027-01' },
      }),
    );
    expect(late.status).toBe(400);

    const gone = await api.call(endpoints.budgetsDelete, {
      params: { id: budget.id },
      query: { fromMonth: '2026-08' },
    });
    expect(gone.deleted).toBe(true);
    expect((await api.call(endpoints.budgetsList, { query: {} })).items).toEqual([]);

    // undo do delete devolve a linha encerrada
    await undo(gone.operationId);
    expect((await api.call(endpoints.budgetsList, { query: {} })).items).toEqual([
      expect.objectContaining({ id: budget.id, toMonth: '2026-10' }),
    ]);

    const missing = await apiError(
      api.call(endpoints.budgetsDelete, {
        params: { id: '0192f000-0000-7000-8000-00000000dead' },
        query: {},
      }),
    );
    expect(missing.status).toBe(404);
  });

  it('categoria de receita como alvo → 422 BUDGET_TARGET_INVALID', async () => {
    const salary = await category('receitas.salario');
    const err = await apiError(
      api.call(endpoints.budgetsSet, {
        body: { target: { type: 'category', categoryId: salary.id }, amountCents: 1_000 },
      }),
    );
    expect({ status: err.status, code: err.code }).toEqual({
      status: 422,
      code: 'BUDGET_TARGET_INVALID',
    });
  });
});

describe('status do mês e histórico (dados sintéticos)', () => {
  async function setupBudgets() {
    await categorizeMerchants({
      'Mercado Ficticio': 'alimentacao.mercado',
      'Padaria Ficticia': 'alimentacao.padaria_lanches',
      'EMPRESA FICTICIA': 'receitas.salario',
    });
    const food = await category('alimentacao');
    const bakery = await category('alimentacao.padaria_lanches');
    const market = await merchantIdOf('Mercado Ficticio');
    // pai: 600 desde ago; entidade Mercado: 350 desde ago; filha padaria: 500 só a partir de set
    await api.call(endpoints.budgetsSet, {
      body: {
        target: { type: 'category', categoryId: food.id },
        amountCents: 60_000,
        fromMonth: '2026-08',
      },
    });
    await api.call(endpoints.budgetsSet, {
      body: {
        target: { type: 'merchant', merchantId: market },
        amountCents: 35_000,
        fromMonth: '2026-08',
      },
    });
    await api.call(endpoints.budgetsSet, {
      body: {
        target: { type: 'category', categoryId: bakery.id },
        amountCents: 50_000,
        fromMonth: '2026-09',
      },
    });
    return { food, bakery, market };
  }

  it('mês corrente: pai soma as filhas, entidade independente; ordem estourada → atenção → ok', async () => {
    const { food, bakery, market } = await setupBudgets();
    const st = await api.call(endpoints.budgetsStatus, { query: {} });
    expect(st).toMatchObject({
      month: '2026-09',
      today: '2026-09-30',
      dayOfMonth: 30,
      daysInMonth: 30,
    });
    expect(
      st.items.map((i) => ({
        id: i.target.id,
        type: i.target.type,
        spent: i.spentCents,
        limit: i.limitCents,
        status: i.status,
      })),
    ).toEqual([
      // Mercado: 300 + 100 = 400 ≥ 350
      { id: market, type: 'merchant', spent: 40_000, limit: 35_000, status: 'over' },
      // Alimentação (pai): mercado 400 + padaria 120 = 520 → 86,7% (≥ 80%)
      { id: food.id, type: 'category', spent: 52_000, limit: 60_000, status: 'attention' },
      // Padaria: 120 de 500 = 24%
      { id: bakery.id, type: 'category', spent: 12_000, limit: 50_000, status: 'ok' },
    ]);
    expect(st.counts).toEqual({ total: 3, ok: 1, attention: 1, over: 1, achieved: 0, upcoming: 0 });
    for (const i of st.items) expect(i.reason.length).toBeGreaterThan(0);
  });

  it('mês fechado: achieved/over; mês futuro: upcoming', async () => {
    await setupBudgets();
    const ago = await api.call(endpoints.budgetsStatus, { query: { month: '2026-08' } });
    expect(ago.counts).toMatchObject({ total: 2, achieved: 1, over: 1 });
    expect(ago.dayOfMonth).toBe(31);
    const out = await api.call(endpoints.budgetsStatus, { query: { month: '2026-11' } });
    expect(out.counts).toMatchObject({ total: 3, upcoming: 3 });
    expect(out.dayOfMonth).toBe(0);
  });

  it('planHistory: receita categorizada entra como receita; números batem com reports.monthly', async () => {
    await setupBudgets();
    // a receita ficou com a categoria da entidade (kind income)
    const salary = await category('receitas.salario');
    const income = await txByText('EMPRESA FICTICIA');
    expect(income.map((tx) => [tx.kind, tx.category?.id, tx.category?.kind])).toEqual([
      ['regular', salary.id, 'income'],
      ['regular', salary.id, 'income'],
    ]);

    const hist = await api.call(endpoints.planHistory, { query: { months: 2 } });
    expect(hist.months.map((m) => m.month)).toEqual(['2026-08', '2026-09']);
    for (const m of hist.months) {
      const rep = await api.call(endpoints.reportsMonthly, { query: { month: m.month } });
      expect({
        month: m.month,
        expensesCents: m.expensesCents,
        incomeCents: m.incomeCents,
        netCents: m.netCents,
      }).toEqual({
        month: m.month,
        expensesCents: rep.expensesCents,
        incomeCents: rep.incomeCents,
        netCents: rep.netCents,
      });
    }
    expect(hist.months).toEqual([
      {
        month: '2026-08',
        closed: true,
        expensesCents: 50_000,
        incomeCents: 400_000,
        netCents: 350_000,
        savedCents: 30_000,
        pixCreditCostCents: 0,
        budgets: { total: 2, achieved: 1, over: 1 },
      },
      {
        month: '2026-09',
        closed: false,
        expensesCents: 52_000,
        incomeCents: 400_000,
        netCents: 348_000,
        // guardou 200, resgatou 50
        savedCents: 15_000,
        pixCreditCostCents: 0,
        budgets: { total: 3, achieved: 0, over: 1 },
      },
    ]);
  });

  it('planHistory sem categorizar a receita: entrada fica pendente (não é receita) e a sobra é negativa', async () => {
    // Comportamento esperado (regras §4a / monthlySummary): entrada sem categoria não vira receita.
    const hist = await api.call(endpoints.planHistory, { query: { months: 1 } });
    const rep = await api.call(endpoints.reportsMonthly, { query: { month: '2026-09' } });
    expect(hist.months[0]).toMatchObject({ incomeCents: 0, netCents: -52_000 });
    expect(rep.uncategorized.inflowCents).toBe(400_000);
  });
});

describe('quanto ainda posso gastar (etapa 06, dados sintéticos)', () => {
  // Relógio próprio: hoje = 2026-10-10 (dia 10 de 31; faltam 22 dias contando hoje).
  const OCT_10 = new Date('2026-10-10T15:00:00.000Z');

  /** Fatura de outubro (vence 08/11): parcela antiga, 1ª parcela, farmácia, passeio e sem categoria. */
  const FATURA_OUT = [
    'date,title,amount',
    '2026-10-02,Loja Alfa Ficticia - Parcela 3/10,"100,00"',
    '2026-10-03,Loja Beta Ficticia - Parcela 1/4,"50,00"',
    '2026-10-05,Farmacia Ficticia,"80,00"',
    '2026-10-06,Passeio Ficticio,"30,00"',
    '2026-10-07,Zeta Sem Categoria,"40,00"',
    '',
  ].join('\n');

  let oct: TestApp;
  beforeEach(async () => {
    oct = await createTestApp({ db, clock: () => OCT_10 });
    api = createInternalApiClient(oct.app, WEB);
    await api.call(endpoints.importsCreate, {
      body: { fileName: 'fatura-out.csv', content: FATURA_OUT, dueDate: '2026-11-08' },
    });
    await categorizeMerchants({
      'Loja Alfa Ficticia': 'compras.eletronicos',
      'Loja Beta Ficticia': 'compras.eletronicos',
      'Farmacia Ficticia': 'saude.farmacia',
      'Passeio Ficticio': 'lazer.passeios',
    });
  });
  afterEach(async () => {
    await oct.close();
  });

  const setBudget = (
    target: { type: 'category'; categoryId: string } | { type: 'merchant'; merchantId: string },
    amountCents: number,
    fromMonth: string,
  ) => api.call(endpoints.budgetsSet, { body: { target, amountCents, fromMonth } });

  it('mês corrente: parcelas k≥2 viram committed, por dia com o relógio, livre e sem limite', async () => {
    const eletronicos = await category('compras.eletronicos');
    const lazer = await category('lazer');
    const passeios = await category('lazer.passeios');
    const farmacia = await category('saude.farmacia');
    const alfa = await merchantIdOf('Loja Alfa Ficticia');
    await setBudget({ type: 'category', categoryId: eletronicos.id }, 20_000, '2026-10');
    await setBudget({ type: 'category', categoryId: lazer.id }, 10_000, '2026-10');
    // filha com teto próprio estourado: o pai já a cobre (não soma no livre nem vira "sem limite")
    await setBudget({ type: 'category', categoryId: passeios.id }, 1_000, '2026-10');
    // entidade: fica fora do "livre nos limites" (o gasto já está na categoria)
    await setBudget({ type: 'merchant', merchantId: alfa }, 50_000, '2026-10');

    const st = await api.call(endpoints.budgetsStatus, { query: {} });
    expect(st).toMatchObject({
      month: '2026-10',
      today: '2026-10-10',
      dayOfMonth: 10,
      daysInMonth: 31,
    });
    const byId = new Map(st.items.map((i) => [i.target.id, i]));
    // Eletrônicos: parcela 3/10 (100) é antiga; 1/4 (50) é compra nova. 200 − 150 = 50 → ⌊5000/22⌋
    expect(byId.get(eletronicos.id)).toMatchObject({
      spentCents: 15_000,
      committedCents: 10_000,
      newSpentCents: 5_000,
      remainingCents: 5_000,
      daysLeft: 22,
      perDayCents: 227,
    });
    // Lazer (pai): passeio 30 → disponível 70 → ⌊7000/22⌋
    expect(byId.get(lazer.id)).toMatchObject({
      spentCents: 3_000,
      committedCents: 0,
      newSpentCents: 3_000,
      remainingCents: 7_000,
      daysLeft: 22,
      perDayCents: 318,
    });
    // Passeios: estourou → sem por dia
    expect(byId.get(passeios.id)).toMatchObject({
      spentCents: 3_000,
      remainingCents: -2_000,
      status: 'over',
      perDayCents: null,
      daysLeft: 22,
    });
    // Entidade Loja Alfa: só a parcela antiga
    expect(byId.get(alfa)).toMatchObject({
      spentCents: 10_000,
      committedCents: 10_000,
      newSpentCents: 0,
      perDayCents: 1_818,
    });
    // livre = eletrônicos 50 + lazer 70 (sem a entidade, sem a filha coberta pelo pai)
    expect(st.freeTotalCents).toBe(12_000);
    // sem limite: só a farmácia (passeios está coberto pelo pai; eletrônicos tem teto)
    expect(st.uncapped).toEqual([
      {
        category: {
          id: farmacia.id,
          label: farmacia.name,
          parentLabel: (await category('saude')).name,
          color: farmacia.color,
          icon: farmacia.icon,
        },
        cents: 8_000,
        count: 1,
      },
    ]);
    expect(st.uncategorizedCents).toBe(4_000);
  });

  it('sem teto no pai, a filha descoberta entra em "sem limite" em ordem decrescente', async () => {
    const eletronicos = await category('compras.eletronicos');
    await setBudget({ type: 'category', categoryId: eletronicos.id }, 20_000, '2026-10');
    const st = await api.call(endpoints.budgetsStatus, { query: {} });
    expect(st.uncapped.map((u) => [u.category.label, u.cents])).toEqual([
      [(await category('saude.farmacia')).name, 8_000],
      [(await category('lazer.passeios')).name, 3_000],
    ]);
  });

  it('mês fechado: por dia null e daysLeft 0; parcelas do mês fechado não vazam para o corrente', async () => {
    const eletronicos = await category('compras.eletronicos');
    await setBudget({ type: 'category', categoryId: eletronicos.id }, 20_000, '2026-09');
    const set = await api.call(endpoints.budgetsStatus, { query: { month: '2026-09' } });
    expect(set).toMatchObject({ month: '2026-09', dayOfMonth: 30, daysInMonth: 30 });
    expect(set.items).toHaveLength(1);
    expect(set.items[0]).toMatchObject({
      spentCents: 0,
      committedCents: 0,
      newSpentCents: 0,
      remainingCents: 20_000,
      status: 'achieved',
      daysLeft: 0,
      perDayCents: null,
    });
    // livre só vale como soma dos disponíveis; mês fechado também soma (folga que sobrou)
    expect(set.freeTotalCents).toBe(20_000);
  });

  // --- fechamento da etapa 06 (QA) ------------------------------------------------------------

  /** Fatura de julho (vence 08/08) e de novembro (vence 08/12), só com parcelas antigas. */
  const FATURA_JUL = [
    'date,title,amount',
    '2026-07-02,Loja Alfa Ficticia - Parcela 2/10,"100,00"',
    '',
  ].join('\n');
  const FATURA_NOV = [
    'date,title,amount',
    '2026-11-02,Loja Alfa Ficticia - Parcela 4/10,"100,00"',
    '',
  ].join('\n');

  it('parcela k≥2 em mês fechado e em mês futuro: committed; por dia null nos dois', async () => {
    for (const [fileName, content, dueDate] of [
      ['fatura-jul.csv', FATURA_JUL, '2026-08-08'],
      ['fatura-nov.csv', FATURA_NOV, '2026-12-08'],
    ] as const) {
      await api.call(endpoints.importsCreate, { body: { fileName, content, dueDate } });
    }
    const eletronicos = await category('compras.eletronicos');
    await setBudget({ type: 'category', categoryId: eletronicos.id }, 20_000, '2026-07');

    const jul = await api.call(endpoints.budgetsStatus, { query: { month: '2026-07' } });
    expect(only(jul.items)).toMatchObject({
      spentCents: 10_000,
      committedCents: 10_000,
      newSpentCents: 0,
      remainingCents: 10_000,
      status: 'achieved',
      daysLeft: 0,
      perDayCents: null,
    });

    const nov = await api.call(endpoints.budgetsStatus, { query: { month: '2026-11' } });
    expect(nov).toMatchObject({ month: '2026-11', dayOfMonth: 0, daysInMonth: 30 });
    expect(only(nov.items)).toMatchObject({
      spentCents: 10_000,
      committedCents: 10_000,
      newSpentCents: 0,
      status: 'upcoming',
      daysLeft: 30,
      perDayCents: null,
    });
  });

  it('reports.monthly, overview e planHistory dão os mesmos valores com e sem a parcela lida', async () => {
    const eletronicos = await category('compras.eletronicos');
    await setBudget({ type: 'category', categoryId: eletronicos.id }, 20_000, '2026-09');
    const snapshot = async () => ({
      monthly: await api.call(endpoints.reportsMonthly, { query: { month: '2026-10' } }),
      overview: await api.call(endpoints.reportsOverview, { query: { months: 3 } }),
      history: await api.call(endpoints.planHistory, { query: { months: 3 } }),
    });
    const withInstallments = await snapshot();
    // âncora conferida à mão: 100 + 50 + 80 + 30 + 40 de gasto em outubro
    expect(withInstallments.monthly.expensesCents).toBe(30_000);
    expect(withInstallments.overview.months.at(-1)).toMatchObject({
      month: '2026-10',
      expensesCents: 30_000,
    });

    // Apaga a informação de parcela direto no banco (com operação, por causa do trigger) e refaz.
    const { result: cleared } = await withOperation(
      oct.db.db,
      { channel: 'web', actor: 'qa' },
      { action: 'test.clear_installments' },
      async (tx) =>
        tx
          .update(transactions)
          .set({ installmentNumber: null, installmentCount: null })
          .where(isNotNull(transactions.installmentNumber))
          .returning({ id: transactions.id }),
    );
    expect(cleared.length).toBeGreaterThanOrEqual(2); // 3/10 e 1/4: o teste não é vazio
    expect(await snapshot()).toEqual(withInstallments);
  });
});

describe('Caixinha', () => {
  const GOAL = {
    name: 'Colchão fictício',
    targetCents: 1_000_000,
    milestones: [
      { cents: 200_000, label: 'Marco B' },
      { cents: 100_000, label: 'Marco A' },
      { cents: 500_000, label: 'Marco C' },
    ],
  };

  it('linhas reserve contam como transferência, nunca gasto', async () => {
    const reserve = (await listAll(api)).filter((tx) => tx.lineClass === 'reserve');
    expect(reserve.map((tx) => tx.amountCents).sort((a, b) => a - b)).toEqual([
      -30_000, -20_000, 5_000,
    ]);
    const rep = await api.call(endpoints.reportsMonthly, { query: { month: '2026-09' } });
    expect(rep.expensesCents).toBe(52_000);
  });

  it('meta sem snapshot: saldo = soma dos fluxos; next.etaMonth em PUT e GET', async () => {
    expect((await api.call(endpoints.savingsGoalsList, {})).items).toEqual([]);

    const put = await api.call(endpoints.savingsGoalsSet, { body: GOAL });
    expect(put).toMatchObject({ created: true, dryRun: false });
    expect(put.item.goal.milestones.map((m) => m.cents)).toEqual([100_000, 200_000, 500_000]);
    // fluxos: +300 (ago) +200 −50 (set) = 450; média jun–ago = 300 ÷ 3 = 100/mês
    const expected = {
      balanceCents: 45_000,
      snapshot: null,
      monthlyAverageCents: 10_000,
      reachedMilestones: [],
      // marco A: faltam 550 → ⌈5,5⌉ = 6 meses a partir de 2026-09
      next: { cents: 100_000, label: 'Marco A', remainingCents: 55_000, etaMonth: '2027-03' },
      // meta: faltam 9 550 → 96 meses
      etaMonth: '2034-09',
    };
    expect(put.item.progress).toMatchObject(expected);
    const list = await api.call(endpoints.savingsGoalsList, {});
    expect(list.today).toBe('2026-09-30');
    expect(only(list.items).progress).toMatchObject(expected);
  });

  it('setBalance: só fluxos depois do snapshot somam (mesmo dia já incluso); conta e progresso batem; undo', async () => {
    await api.call(endpoints.savingsGoalsSet, { body: GOAL });
    const id = await savingsAccountId();

    // snapshot no dia da aplicação de 200: ela já está no saldo; só o resgate de 50 (15/09) soma
    const set = await api.call(endpoints.accountsSetBalance, {
      params: { id },
      body: { asOf: '2026-09-10', cents: 150_000 },
    });
    expect(set).toMatchObject({ replaced: false, account: { kind: 'savings' } });
    expect(set.account.balance?.cents).toBe(145_000);

    const p = only((await api.call(endpoints.savingsGoalsList, {})).items).progress;
    expect(p).toMatchObject({
      balanceCents: 145_000,
      snapshot: { date: '2026-09-10', cents: 150_000, source: 'manual' },
      flowsSinceSnapshotCents: -5_000,
      reachedMilestones: [{ cents: 100_000, label: 'Marco A' }],
      // marco B: faltam 550 → 6 meses; meta: faltam 8 550 → 86 meses
      next: { cents: 200_000, remainingCents: 55_000, etaMonth: '2027-03' },
      etaMonth: '2033-11',
    });

    // snapshot antes da aplicação de agosto: as três linhas somam
    const before = await api.call(endpoints.accountsSetBalance, {
      params: { id },
      body: { asOf: '2026-08-01', cents: 10_000 },
    });
    expect(before.account.balance?.cents).toBe(145_000); // o mais recente (10/09) continua valendo

    await undo(set.operationId as string);
    const after = only((await api.call(endpoints.savingsGoalsList, {})).items).progress;
    expect(after).toMatchObject({
      balanceCents: 10_000 + 45_000,
      snapshot: { date: '2026-08-01', cents: 10_000 },
    });
  });

  it('marcos esgotados: next = a própria meta com a previsão dela', async () => {
    const res = await api.call(endpoints.savingsGoalsSet, {
      body: { ...GOAL, milestones: [{ cents: 10_000, label: 'Primeiro' }] },
    });
    expect(res.item.progress.next).toEqual({
      cents: GOAL.targetCents,
      label: GOAL.name,
      remainingCents: 955_000,
      etaMonth: res.item.progress.etaMonth,
    });
    expect(res.item.progress.etaMonth).toBe('2034-09');
  });

  it('setBalance em cartão → 422; data futura → 400', async () => {
    const accs = (await api.call(endpoints.accountsList, {})).items;
    const card = only(accs.filter((a) => a.kind === 'credit_card'));
    const err = await apiError(
      api.call(endpoints.accountsSetBalance, { params: { id: card.id }, body: { cents: 1 } }),
    );
    expect({ status: err.status, code: err.code }).toEqual({
      status: 422,
      code: 'BALANCE_ACCOUNT_INVALID',
    });
    const future = await apiError(
      api.call(endpoints.accountsSetBalance, {
        params: { id: await savingsAccountId() },
        body: { asOf: '2026-10-01', cents: 1 },
      }),
    );
    expect(future.status).toBe(400);
  });
});
