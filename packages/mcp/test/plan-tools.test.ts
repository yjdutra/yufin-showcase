import {
  type Account,
  ApiError,
  type Budget,
  type BudgetStatus,
  type Plan,
  PlanErrorCode,
  type SavingsGoalList,
  type SetBudgetBody,
  type UpdatePlanBody,
} from '@yufin/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeApi } from './helpers/fake-api.ts';
import { connectInMemory } from './helpers/in-memory-client.ts';

/** UUID v7 determinístico para fixtures. Todos os dados abaixo são fictícios. */
const id = (n: number) => `0192f000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

const NOW = '2026-10-01T12:00:00.000Z';
const CATEGORY_ID = id(10);
const MERCHANT_ID = id(11);
const SAVINGS_ACCOUNT_ID = id(20);

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function connect(handlers: Record<string, (input: unknown) => unknown>) {
  const api = fakeApi(handlers);
  const onUnexpectedError = vi.fn();
  const conn = await connectInMemory({ api, onUnexpectedError });
  close = conn.close;
  return { client: conn.client, api, onUnexpectedError };
}

type ErrorBody = { error: { code: string; message: string; hint?: string } };
type Sc = Record<string, unknown>;

function sampleBudget(overrides: Partial<Budget> = {}): Budget {
  return {
    id: id(30),
    target: {
      type: 'category',
      id: CATEGORY_ID,
      label: 'Bebidas',
      parentLabel: 'Alimentação',
      color: null,
      icon: null,
      deleted: false,
    },
    amountCents: 28_550,
    fromMonth: '2026-10',
    toMonth: null,
    notes: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function sampleStatus(budget: Budget, spentCents: number): BudgetStatus {
  return {
    month: '2026-10',
    today: '2026-10-01',
    dayOfMonth: 1,
    daysInMonth: 31,
    items: [
      {
        budgetId: budget.id,
        target: budget.target,
        limitCents: budget.amountCents,
        spentCents,
        committedCents: 600,
        newSpentCents: spentCents - 600,
        expectedCents: 921,
        remainingCents: budget.amountCents - spentCents,
        usedRatio: spentCents / budget.amountCents,
        daysLeft: 31,
        perDayCents: Math.floor((budget.amountCents - spentCents) / 31),
        status: 'ok',
        reason: 'Usou 4% do teto; pelo ritmo, o esperado até o dia 1/31 é R$ 9,21.',
      },
    ],
    freeTotalCents: budget.amountCents - spentCents,
    uncapped: [
      {
        category: {
          id: id(12),
          label: 'Farmácia',
          parentLabel: 'Saúde',
          color: null,
          icon: null,
        },
        cents: 4_500,
        count: 2,
      },
    ],
    uncategorizedCents: 1_200,
    counts: { total: 1, ok: 1, attention: 0, over: 0, achieved: 0, upcoming: 0 },
  };
}

function samplePlan(body: UpdatePlanBody): Plan {
  return {
    id: id(40),
    title: body.title,
    summary: body.summary ?? '',
    startedOn: body.startedOn,
    rules: body.rules ?? [],
    phases: (body.phases ?? []).map((p) => ({
      title: p.title,
      description: p.description ?? '',
      status: p.status,
    })),
    notes: body.notes ?? null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function savingsAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: SAVINGS_ACCOUNT_ID,
    kind: 'savings',
    name: 'Caixinha',
    institution: 'Nubank',
    isPrimary: true,
    cycleStrategy: null,
    dueDay: null,
    closingOffsetDays: null,
    creditLimitCents: null,
    balance: null,
    firstTransactionDate: null,
    lastTransactionDate: null,
    transactionCount: 0,
    createdAt: NOW,
    ...overrides,
  };
}

function sampleSavings(snapshot: { date: string; cents: number } | null): SavingsGoalList {
  const balance = snapshot?.cents ?? 0;
  return {
    today: '2026-10-01',
    items: [
      {
        goal: {
          id: id(50),
          name: 'Caixinha',
          accountId: SAVINGS_ACCOUNT_ID,
          targetCents: 1_000_000,
          targetDate: null,
          milestones: [
            { cents: 100_000, label: 'Marco fictício A' },
            { cents: 200_000, label: 'Marco fictício B' },
          ],
          createdAt: NOW,
          updatedAt: NOW,
        },
        accountName: 'Caixinha',
        progress: {
          balanceCents: balance,
          ratio: balance / 1_000_000,
          reached: false,
          missingCents: 1_000_000 - balance,
          reachedMilestones:
            balance >= 100_000 ? [{ cents: 100_000, label: 'Marco fictício A' }] : [],
          next: {
            cents: 200_000,
            label: 'Marco fictício B',
            remainingCents: 200_000 - balance,
            etaMonth: '2027-02',
          },
          monthlyAverageCents: 30_000,
          etaMonth: '2029-01',
          snapshot: snapshot === null ? null : { ...snapshot, source: 'manual' },
          flowsSinceSnapshotCents: 0,
          explanation: ['Saldo = saldo informado.'],
        },
      },
    ],
  };
}

describe('tools de plano, metas e Caixinha', () => {
  it('sequência set_budget → get_budget_status → update_plan → get_plan → set_account_balance → get_savings_progress', async () => {
    let budget: Budget | null = null;
    let plan: Plan | null = null;
    let snapshot: { date: string; cents: number } | null = null;
    const { client, api, onUnexpectedError } = await connect({
      'budgets.set': (input) => {
        const body = (input as { body: SetBudgetBody }).body;
        budget = sampleBudget({ amountCents: body.amountCents });
        // Campo a mais na resposta da API não pode vazar para a saída da tool.
        return {
          dryRun: false,
          budget: { ...budget, extraField: 'x' },
          closed: [],
          replaced: [],
          operationId: id(60),
          extraTop: 1,
        };
      },
      'budgets.status': () => ({ ...sampleStatus(budget as Budget, 1_000), extra: true }),
      'plan.update': (input) => {
        const body = (input as { body: UpdatePlanBody }).body;
        plan = samplePlan(body);
        return { dryRun: false, plan, created: true, operationId: id(61) };
      },
      'plan.get': () => ({ plan }),
      'accounts.setBalance': (input) => {
        const { body } = input as { body: { cents: number; asOf?: string } };
        snapshot = { date: body.asOf ?? '2026-10-01', cents: body.cents };
        return {
          dryRun: false,
          account: savingsAccount({
            balance: {
              cents: body.cents,
              asOf: snapshot.date,
              anchor: { date: snapshot.date, cents: body.cents, source: 'manual' },
            },
          }),
          replaced: false,
          operationId: id(62),
        };
      },
      'savingsGoals.list': () => sampleSavings(snapshot),
    });

    // 1. set_budget: reais → centavos, alvo por categoryId
    const set = await client.callTool({
      name: 'set_budget',
      arguments: { categoryId: CATEGORY_ID, amountReais: 285.5, fromMonth: '2026-10' },
    });
    expect(set.isError).toBeFalsy();
    expect(api.calls[0]).toEqual({
      id: 'budgets.set',
      input: {
        body: {
          target: { type: 'category', categoryId: CATEGORY_ID },
          amountCents: 28_550,
          fromMonth: '2026-10',
          onlyThisMonth: false,
          notes: null,
          dryRun: false,
        },
      },
    });
    const setSc = set.structuredContent as Sc;
    expect(setSc.operationId).toBe(id(60));
    expect(setSc).not.toHaveProperty('extraTop');
    expect(setSc.budget).not.toHaveProperty('extraField');
    expect((setSc.budget as { target: Sc }).target).toEqual({
      type: 'category',
      id: CATEGORY_ID,
      label: 'Bebidas',
      parentLabel: 'Alimentação',
      deleted: false,
    });

    // 2. get_budget_status
    const status = await client.callTool({ name: 'get_budget_status', arguments: {} });
    expect(status.isError).toBeFalsy();
    expect(api.calls[1]).toEqual({ id: 'budgets.status', input: { query: {} } });
    const statusSc = status.structuredContent as Sc;
    expect(statusSc).not.toHaveProperty('extra');
    expect(statusSc.counts).toMatchObject({ total: 1, ok: 1 });
    expect((statusSc.items as Sc[])[0]).toMatchObject({
      limitCents: 28_550,
      spentCents: 1_000,
      committedCents: 600,
      newSpentCents: 400,
      remainingCents: 27_550,
      daysLeft: 31,
      perDayCents: 888,
      status: 'ok',
    });
    expect(statusSc).toMatchObject({ freeTotalCents: 27_550, uncategorizedCents: 1_200 });
    // Campo a campo: cor/ícone da categoria não vão para a saída.
    expect(statusSc.uncapped).toEqual([
      {
        category: { id: id(12), label: 'Farmácia', parentLabel: 'Saúde' },
        cents: 4_500,
        count: 2,
      },
    ]);

    // 3. update_plan (todos os campos) e 4. get_plan com as quebras de linha preservadas
    const update = await client.callTool({
      name: 'update_plan',
      arguments: {
        title: 'Plano fictício',
        summary: 'Sair do crédito.',
        startedOn: '2026-10-01',
        rules: ['Regra A', 'Regra B'],
        phases: [
          { title: 'Fase 1', description: 'Estancar', status: 'current' },
          { title: 'Fase 2', description: '', status: 'next' },
        ],
        notes: 'Linha 1\nLinha 2',
      },
    });
    expect(update.isError).toBeFalsy();
    expect(update.structuredContent).toMatchObject({ created: true, operationId: id(61) });
    const got = await client.callTool({ name: 'get_plan', arguments: {} });
    expect(got.isError).toBeFalsy();
    const gotPlan = (got.structuredContent as { plan: Sc }).plan;
    expect(gotPlan).toMatchObject({
      title: 'Plano fictício',
      rules: ['Regra A', 'Regra B'],
      notes: 'Linha 1\nLinha 2',
    });
    expect(gotPlan).not.toHaveProperty('createdAt');

    // 5. set_account_balance (reais) e 6. get_savings_progress
    const bal = await client.callTool({
      name: 'set_account_balance',
      arguments: { accountId: SAVINGS_ACCOUNT_ID, balanceReais: 1234.56, asOf: '2026-09-20' },
    });
    expect(bal.isError).toBeFalsy();
    expect(api.calls.at(-1)).toEqual({
      id: 'accounts.setBalance',
      input: {
        params: { id: SAVINGS_ACCOUNT_ID },
        body: { cents: 123_456, dryRun: false, asOf: '2026-09-20' },
      },
    });
    expect((bal.structuredContent as { account: Sc }).account).toMatchObject({ kind: 'savings' });

    const progress = await client.callTool({ name: 'get_savings_progress', arguments: {} });
    expect(progress.isError).toBeFalsy();
    const item = (progress.structuredContent as { items: Array<{ progress: Sc }> }).items[0];
    expect(item?.progress).toMatchObject({
      balanceCents: 123_456,
      snapshotAgeDays: 11,
      reachedMilestones: [{ cents: 100_000, label: 'Marco fictício A' }],
      next: { cents: 200_000, remainingCents: 76_544, etaMonth: '2027-02' },
    });
    expect(onUnexpectedError).not.toHaveBeenCalled();
  });

  it('listTools: get_budget_status só leitura, com os campos de "quanto posso gastar"', async () => {
    const { client } = await connect({});
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === 'get_budget_status');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true });
    expect(tool?.description).toMatch(/quanto ainda posso gastar/);
    expect(tool?.description).toMatch(/perDayCents/);
    expect(tool?.description).toMatch(/committedCents/);
    const out = (tool?.outputSchema?.properties ?? {}) as Record<string, unknown>;
    expect(Object.keys(out).sort()).toEqual(
      [
        'counts',
        'dayOfMonth',
        'daysInMonth',
        'freeTotalCents',
        'items',
        'month',
        'today',
        'uncapped',
        'uncategorizedCents',
      ].sort(),
    );
    const item = (out.items as { items: { properties: Record<string, unknown> } }).items;
    expect(Object.keys(item.properties)).toEqual(
      expect.arrayContaining(['committedCents', 'newSpentCents', 'perDayCents', 'daysLeft']),
    );
  });

  it('get_budget_status saneia o rótulo da categoria em uncapped e aceita perDayCents nulo', async () => {
    const budget = sampleBudget();
    const base = sampleStatus(budget, 30_000);
    const { client } = await connect({
      'budgets.status': () => ({
        ...base,
        month: '2026-09',
        items: base.items.map((i) => ({ ...i, daysLeft: 0, perDayCents: null, status: 'over' })),
        freeTotalCents: 0,
        uncapped: [
          {
            category: {
              id: id(13),
              label: 'Categoria​\nFictícia‮',
              parentLabel: null,
              color: null,
              icon: null,
            },
            cents: 900,
            count: 1,
          },
        ],
      }),
    });
    const res = await client.callTool({
      name: 'get_budget_status',
      arguments: { month: '2026-09' },
    });
    expect(res.isError).toBeFalsy();
    const sc = res.structuredContent as { items: Sc[]; uncapped: Array<{ category: Sc }> };
    expect(sc.items[0]).toMatchObject({ daysLeft: 0, perDayCents: null, remainingCents: -1_450 });
    expect(sc.uncapped[0]?.category).toEqual({
      id: id(13),
      label: 'Categoria Fictícia',
      parentLabel: null,
    });
  });

  it('set_budget exige exatamente um alvo, sem chamar a API', async () => {
    const { client, api } = await connect({});
    for (const args of [
      { amountReais: 100 },
      { categoryId: CATEGORY_ID, merchantId: MERCHANT_ID, amountReais: 100 },
    ]) {
      const res = await client.callTool({ name: 'set_budget', arguments: args });
      expect(res.isError).toBe(true);
      expect((res.structuredContent as ErrorBody).error.code).toBe('BUDGET_TARGET_REQUIRED');
    }
    const cents = await client.callTool({
      name: 'set_budget',
      arguments: { merchantId: MERCHANT_ID, amountReais: 10.005 },
    });
    expect((cents.structuredContent as ErrorBody).error.code).toBe('INVALID_AMOUNT');
    expect(api.calls).toHaveLength(0);
  });

  it('set_budget por entidade saneia o apelido e repassa a dica de BUDGET_TARGET_INVALID', async () => {
    let fail = false;
    const { client } = await connect({
      'budgets.set': () => {
        if (fail) {
          throw new ApiError(422, PlanErrorCode.BUDGET_TARGET_INVALID, 'Alvo inválido.');
        }
        return {
          dryRun: true,
          budget: sampleBudget({
            target: {
              type: 'merchant',
              id: MERCHANT_ID,
              label: 'Loja​\nFictícia‮',
              parentLabel: null,
              color: null,
              icon: null,
              deleted: false,
            },
          }),
          closed: [sampleBudget({ id: id(31), fromMonth: '2026-08', toMonth: '2026-09' })],
          replaced: [],
          operationId: null,
        };
      },
    });
    const res = await client.callTool({
      name: 'set_budget',
      arguments: { merchantId: MERCHANT_ID, amountReais: 200, dryRun: true },
    });
    expect(res.isError).toBeFalsy();
    const sc = res.structuredContent as { budget: { target: Sc }; closed: Sc[]; operationId: null };
    expect(sc.budget.target.label).toBe('Loja Fictícia');
    expect(sc.closed).toHaveLength(1);
    expect(sc.operationId).toBeNull();

    fail = true;
    const err = await client.callTool({
      name: 'set_budget',
      arguments: { categoryId: CATEGORY_ID, amountReais: 50 },
    });
    expect(err.isError).toBe(true);
    const body = (err.structuredContent as ErrorBody).error;
    expect(body.code).toBe(PlanErrorCode.BUDGET_TARGET_INVALID);
    expect(body.hint).toContain('list_categories');
  });

  it('delete_budget repassa fromMonth e list_budgets/get_plan_history montam a saída', async () => {
    const { client, api } = await connect({
      'budgets.delete': () => ({
        budget: sampleBudget({ toMonth: '2026-12' }),
        deleted: false,
        operationId: id(63),
      }),
      'budgets.list': () => ({ items: [sampleBudget()] }),
      'plan.history': () => ({
        months: [
          {
            month: '2026-09',
            closed: true,
            expensesCents: 100_000,
            incomeCents: 150_000,
            netCents: 50_000,
            savedCents: 20_000,
            pixCreditCostCents: 3_000,
            budgets: { total: 2, achieved: 1, over: 1 },
          },
        ],
      }),
      'plan.get': () => ({ plan: null }),
    });
    const del = await client.callTool({
      name: 'delete_budget',
      arguments: { budgetId: id(30), fromMonth: '2027-01' },
    });
    expect(del.isError).toBeFalsy();
    expect(api.calls[0]).toEqual({
      id: 'budgets.delete',
      input: { params: { id: id(30) }, query: { fromMonth: '2027-01' } },
    });
    expect(del.structuredContent).toMatchObject({ deleted: false, budget: { toMonth: '2026-12' } });

    const list = await client.callTool({ name: 'list_budgets', arguments: { month: '2026-10' } });
    expect(list.isError).toBeFalsy();
    expect(api.calls[1]).toEqual({ id: 'budgets.list', input: { query: { month: '2026-10' } } });

    const hist = await client.callTool({ name: 'get_plan_history', arguments: {} });
    expect(hist.isError).toBeFalsy();
    expect(api.calls[2]).toEqual({ id: 'plan.history', input: { query: { months: 6 } } });
    expect((hist.structuredContent as { months: Sc[] }).months[0]).toMatchObject({
      savedCents: 20_000,
      budgets: { over: 1 },
    });

    const empty = await client.callTool({ name: 'get_plan', arguments: {} });
    expect(empty.structuredContent).toEqual({ plan: null });
  });

  it('set_savings_goal converte meta e marcos de reais para centavos', async () => {
    const { client, api } = await connect({
      'savingsGoals.set': () => {
        const list = sampleSavings(null);
        return {
          dryRun: true,
          item: list.items[0],
          created: true,
          operationId: null,
        };
      },
    });
    const res = await client.callTool({
      name: 'set_savings_goal',
      arguments: {
        targetReais: 10_000,
        milestones: [
          { reais: 1000, label: 'Marco fictício A' },
          { reais: 2000, label: 'Marco fictício B' },
        ],
        dryRun: true,
      },
    });
    expect(res.isError).toBeFalsy();
    expect(api.calls[0]).toEqual({
      id: 'savingsGoals.set',
      input: {
        body: {
          name: 'Caixinha',
          targetCents: 1_000_000,
          targetDate: null,
          milestones: [
            { cents: 100_000, label: 'Marco fictício A' },
            { cents: 200_000, label: 'Marco fictício B' },
          ],
          dryRun: true,
        },
      },
    });
    expect(res.structuredContent).toMatchObject({
      dryRun: true,
      created: true,
      goal: { accountId: SAVINGS_ACCOUNT_ID, progress: { snapshot: null, snapshotAgeDays: null } },
    });
  });
});
