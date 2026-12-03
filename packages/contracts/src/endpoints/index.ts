import { accountsList, accountsUpdate } from './accounts.ts';
import { authLogin, authLogout, authRevokeSessions, authSession } from './auth.ts';
import { budgetsDelete, budgetsList, budgetsSet, budgetsStatus } from './budgets.ts';
import {
  categoriesCreate,
  categoriesDelete,
  categoriesList,
  categoriesUpdate,
} from './categories.ts';
import {
  categoryRulesApply,
  categoryRulesDelete,
  categoryRulesList,
  categoryRulesUpdate,
  categoryRulesUpsert,
} from './category-rules.ts';
import { importsCreate, importsList } from './imports.ts';
import { invoicesGet, invoicesList } from './invoices.ts';
import {
  merchantsBulkUpdate,
  merchantsGet,
  merchantsList,
  merchantsMerge,
  merchantsUpdate,
} from './merchants.ts';
import { operationsList, operationsUndo } from './operations.ts';
import { planGet, planHistory, planUpdate } from './plan.ts';
import { reportsMonthly, reportsOverview, reportsPixCreditCost } from './reports.ts';
import { accountsSetBalance, savingsGoalsList, savingsGoalsSet } from './savings.ts';
import { syncRun, syncStatus } from './sync.ts';
import { health, status } from './system.ts';
import {
  transactionsCategorize,
  transactionsDelete,
  transactionsList,
  transactionsUpdate,
} from './transactions.ts';
import { transfersLink, transfersUnlink } from './transfers.ts';

export * from './accounts.ts';
export type {
  LoginBody,
  RevokeSessionsBody,
  RevokeSessionsResult,
  SessionInfo,
  SessionState,
} from './auth.ts';
export {
  authLogin,
  authLogout,
  authRevokeSessions,
  authSession,
  LoginBodySchema,
  RevokeSessionsBodySchema,
  RevokeSessionsResultSchema,
  SessionInfoSchema,
  SessionStateSchema,
} from './auth.ts';
export * from './budgets.ts';
export * from './categories.ts';
export * from './category-rules.ts';
export * from './imports.ts';
export * from './invoices.ts';
export * from './ledger-shared.ts';
export * from './merchants.ts';
export * from './operations.ts';
export * from './plan.ts';
export * from './reports.ts';
export * from './savings.ts';
export * from './sync.ts';
export type { Health, Status } from './system.ts';
export { HealthSchema, health, StatusSchema, status } from './system.ts';
export * from './transactions.ts';
export * from './transfers.ts';

/**
 * Registro plano de todos os endpoints (a api itera `Object.values` para conferir rotas e OpenAPI).
 * Chave = camelCase do `id` (`auth.login` → `authLogin`); o grupo `system` fica sem prefixo.
 */
export const endpoints = {
  health,
  status,
  authLogin,
  authLogout,
  authSession,
  authRevokeSessions,
  accountsList,
  accountsUpdate,
  importsCreate,
  importsList,
  invoicesList,
  invoicesGet,
  transactionsList,
  transactionsUpdate,
  transactionsDelete,
  transactionsCategorize,
  transfersLink,
  transfersUnlink,
  operationsList,
  operationsUndo,
  categoriesList,
  categoriesCreate,
  categoriesUpdate,
  categoriesDelete,
  categoryRulesList,
  categoryRulesUpsert,
  categoryRulesUpdate,
  categoryRulesDelete,
  categoryRulesApply,
  merchantsList,
  merchantsGet,
  merchantsUpdate,
  merchantsBulkUpdate,
  merchantsMerge,
  reportsMonthly,
  reportsOverview,
  reportsPixCreditCost,
  accountsSetBalance,
  planGet,
  planUpdate,
  planHistory,
  budgetsList,
  budgetsSet,
  budgetsDelete,
  budgetsStatus,
  savingsGoalsList,
  savingsGoalsSet,
  syncStatus,
  syncRun,
} as const;
export type Endpoints = typeof endpoints;
