import { endpoints } from '@yufin/contracts';
import { foldText } from '@yufin/domain';
import type { FastifyInstance } from 'fastify';
import type { DbHandle } from '../db/client.ts';
import { registerEndpoint as route } from '../http/register-endpoint.ts';
import {
  applyCategoryRules,
  createCategory,
  deleteCategory,
  deleteCategoryRule,
  listCategories,
  listCategoryRules,
  updateCategory,
  updateCategoryRule,
  upsertCategoryRule,
} from '../services/categories.ts';
import { categorizeTransactions } from '../services/categorize.ts';
import { type CategoryDomain, categoryDomain } from '../services/category-domain.ts';
import { todayAt } from '../services/ledger-read.ts';
import {
  bulkUpdateMerchants,
  getMerchant,
  listMerchants,
  mergeMerchants,
  updateMerchant,
} from '../services/merchants.ts';
import {
  monthlyReport,
  monthRange,
  overviewReport,
  pixCreditCostReport,
} from '../services/reports.ts';
import { need } from './ledger.ts';

export interface CategoryRouteDeps {
  db: DbHandle;
  clock: () => Date;
  /** Porta do domínio de categorias/entidades (padrão: `categoryDomain`). */
  domain?: CategoryDomain;
}

/**
 * Rotas do Marco B: categorias, regras, entidades, categorização de lançamentos e relatórios.
 * Toda mutação roda em `withOperation` com o canal do caller (undo genérico).
 */
export function registerCategoryRoutes(app: FastifyInstance, deps: CategoryRouteDeps): void {
  const db = deps.db.db;
  const domain = deps.domain ?? categoryDomain;

  // Categorias
  route(app, endpoints.categoriesList, async ({ query }) => ({
    items: await listCategories(db, query.includeDeleted),
  }));
  route(app, endpoints.categoriesCreate, async ({ body }, { caller }) =>
    createCategory(db, need(caller), body),
  );
  route(app, endpoints.categoriesUpdate, async ({ params, body }, { caller }) =>
    updateCategory(db, need(caller), params.id, body),
  );
  route(app, endpoints.categoriesDelete, async ({ params, query }, { caller }) =>
    deleteCategory(db, need(caller), params.id, query.reassignTo, domain),
  );

  // Regras
  route(app, endpoints.categoryRulesList, async ({ query }) => ({
    items: await listCategoryRules(db, query.categoryId, domain),
  }));
  route(app, endpoints.categoryRulesUpsert, async ({ body }, { caller }) =>
    upsertCategoryRule(db, need(caller), body, domain),
  );
  route(app, endpoints.categoryRulesUpdate, async ({ params, body }, { caller }) =>
    updateCategoryRule(db, need(caller), params.id, body, domain),
  );
  route(app, endpoints.categoryRulesDelete, async ({ params }, { caller }) =>
    deleteCategoryRule(db, need(caller), params.id),
  );
  route(app, endpoints.categoryRulesApply, async ({ body }, { caller }) =>
    applyCategoryRules(db, need(caller), body, domain),
  );

  // Entidades
  route(app, endpoints.merchantsList, async ({ query }) => listMerchants(db, query, { foldText }));
  route(app, endpoints.merchantsGet, async ({ params }) => getMerchant(db, params.id));
  route(app, endpoints.merchantsUpdate, async ({ params, body }, { caller }) =>
    updateMerchant(db, need(caller), params.id, body, domain),
  );
  route(app, endpoints.merchantsBulkUpdate, async ({ body }, { caller }) =>
    bulkUpdateMerchants(db, need(caller), body, domain),
  );
  route(app, endpoints.merchantsMerge, async ({ body }, { caller }) =>
    mergeMerchants(db, need(caller), body, domain),
  );

  // Categorização de lançamentos
  route(app, endpoints.transactionsCategorize, async ({ body }, { caller }) =>
    categorizeTransactions(db, need(caller), body, domain),
  );

  // Relatórios
  route(app, endpoints.reportsMonthly, async ({ query }) => monthlyReport(db, query.month));
  route(app, endpoints.reportsOverview, async ({ query }) =>
    overviewReport(db, query.until ?? todayAt(deps.clock()).slice(0, 7), query.months),
  );
  route(app, endpoints.reportsPixCreditCost, async ({ query }) =>
    pixCreditCostReport(
      db,
      query.month !== undefined
        ? monthRange(query.month)
        : { from: query.from as string, to: query.to as string },
    ),
  );
}
