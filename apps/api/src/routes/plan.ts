import { endpoints } from '@yufin/contracts';
import type { FastifyInstance } from 'fastify';
import type { DbHandle } from '../db/client.ts';
import { registerEndpoint as route } from '../http/register-endpoint.ts';
import { budgetStatusReport, deleteBudget, listBudgets, setBudget } from '../services/budgets.ts';
import { todayAt } from '../services/ledger-read.ts';
import { getPlan, planHistory, updatePlan } from '../services/plan.ts';
import { listSavingsGoals, setAccountBalance, setSavingsGoal } from '../services/savings.ts';
import { need } from './ledger.ts';

export interface PlanRouteDeps {
  db: DbHandle;
  /** Relógio (hoje em America/Sao_Paulo; injetável nos testes). */
  clock: () => Date;
}

/**
 * Rotas da Etapa 04: plano, metas mensais e Caixinha. Toda mutação roda em `withOperation` com o
 * canal do caller (undo genérico).
 */
export function registerPlanRoutes(app: FastifyInstance, deps: PlanRouteDeps): void {
  const db = deps.db.db;
  const today = () => todayAt(deps.clock());

  // Plano
  route(app, endpoints.planGet, async () => getPlan(db));
  route(app, endpoints.planUpdate, async ({ body }, { caller }) =>
    updatePlan(db, need(caller), body),
  );
  route(app, endpoints.planHistory, async ({ query }) => {
    const t = today();
    return planHistory(db, query.until ?? t.slice(0, 7), query.months, t);
  });

  // Metas mensais
  route(app, endpoints.budgetsList, async ({ query }) => listBudgets(db, query));
  route(app, endpoints.budgetsSet, async ({ body }, { caller }) =>
    setBudget(db, need(caller), body, today()),
  );
  route(app, endpoints.budgetsDelete, async ({ params, query }, { caller }) =>
    deleteBudget(db, need(caller), params.id, query.fromMonth),
  );
  route(app, endpoints.budgetsStatus, async ({ query }) => {
    const t = today();
    return budgetStatusReport(db, query.month ?? t.slice(0, 7), t);
  });

  // Caixinha
  route(app, endpoints.savingsGoalsList, async () => listSavingsGoals(db, today()));
  route(app, endpoints.savingsGoalsSet, async ({ body }, { caller }) =>
    setSavingsGoal(db, need(caller), body, today()),
  );
  route(app, endpoints.accountsSetBalance, async ({ params, body }, { caller }) =>
    setAccountBalance(db, need(caller), params.id, body, today()),
  );
}
