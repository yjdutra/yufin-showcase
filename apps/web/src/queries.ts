import { infiniteQueryOptions, keepPreviousData, queryOptions } from '@tanstack/react-query';
import {
  type Account,
  ApiError,
  type Category,
  ContractError,
  endpoints,
  type Invoice,
  type ListMerchantsQuery,
  type ListTransactionsQuery,
} from '@yufin/contracts';
import { api } from './api.ts';
import { addDays, todayCivil } from './format.ts';

// Queries do livro-razão (Marco A). Tudo pelo client único; nenhuma regra de negócio aqui: total,
// pago, status e saldo vêm prontos da API. A UI só deriva "Vencida" (shell/faturas.md).

export const ledgerKeys = {
  all: ['ledger'] as const,
  accounts: ['ledger', 'accounts'] as const,
  latestImport: ['ledger', 'imports', 'latest'] as const,
  invoices: (accountId?: string) => ['ledger', 'invoices', accountId ?? 'all'] as const,
  invoice: (id: string) => ['ledger', 'invoice', id] as const,
  transactions: (filters: TransactionFilters) => ['ledger', 'transactions', filters] as const,
  transactionsAll: ['ledger', 'transactions'] as const,
  categories: ['ledger', 'categories'] as const,
  merchantsAll: ['ledger', 'merchants'] as const,
  merchants: (filters: MerchantFilters) => ['ledger', 'merchants', 'list', filters] as const,
  merchant: (id: string) => ['ledger', 'merchants', 'one', id] as const,
  reportsAll: ['ledger', 'reports'] as const,
  monthly: (month: string) => ['ledger', 'reports', 'monthly', month] as const,
  overview: (until: string, months: number) =>
    ['ledger', 'reports', 'overview', until, months] as const,
  pixCost: (month: string) => ['ledger', 'reports', 'pix-credit-cost', month] as const,
  // Etapa 04: sob `ledger` porque gasto das metas e saldo da Caixinha mudam com os lançamentos
  // (as mutações invalidam `['ledger']`).
  plan: ['ledger', 'plan'] as const,
  planHistory: (months: number) => ['ledger', 'plan', 'history', months] as const,
  budgets: ['ledger', 'budgets', 'list'] as const,
  budgetsStatus: (month: string) => ['ledger', 'budgets', 'status', month] as const,
  savingsGoals: ['ledger', 'savings-goals'] as const,
  // Etapa 05: sob `ledger` para o "Desfazer" (que invalida `['ledger']`) refletir na linha da home.
  syncStatus: ['ledger', 'sync', 'status'] as const,
};

export const accountsQuery = queryOptions({
  queryKey: ledgerKeys.accounts,
  queryFn: () => api.call(endpoints.accountsList, {}),
  staleTime: 60_000,
});

export const latestImportQuery = queryOptions({
  queryKey: ledgerKeys.latestImport,
  // Sem importação: `null` (o TanStack Query não aceita `undefined` como dado).
  queryFn: async () =>
    (await api.call(endpoints.importsList, { query: { limit: 1 } })).items[0] ?? null,
  staleTime: 60_000,
});

export function invoicesQuery(accountId?: string) {
  return queryOptions({
    queryKey: ledgerKeys.invoices(accountId),
    queryFn: async () =>
      (await api.call(endpoints.invoicesList, { query: accountId ? { accountId } : {} })).items,
    staleTime: 60_000,
  });
}

export function invoiceQuery(id: string) {
  return queryOptions({
    queryKey: ledgerKeys.invoice(id),
    queryFn: () => api.call(endpoints.invoicesGet, { params: { id } }),
    staleTime: 60_000,
    // ‹ › entre faturas: o detalhe anterior fica na tela (com aria-busy) até o novo chegar, sem
    // desmontar o cabeçalho nem perder o foco do botão usado.
    placeholderData: keepPreviousData,
    // 404 ou id fora do formato não melhoram com nova tentativa.
    retry: (count, error) => !isNotFound(error) && count < 1,
  });
}

export type TransactionFilters = Omit<ListTransactionsQuery, 'cursor' | 'limit' | 'includeDeleted'>;

export const TRANSACTIONS_PAGE = 50;

export function transactionsQuery(filters: TransactionFilters) {
  return infiniteQueryOptions({
    queryKey: ledgerKeys.transactions(filters),
    queryFn: ({ pageParam }) =>
      api.call(endpoints.transactionsList, {
        query: {
          ...filters,
          limit: TRANSACTIONS_PAGE,
          ...(pageParam ? { cursor: pageParam } : {}),
        },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

// ---------------------------------------------------------------------------------------------
// Marco B: categorias, entidades e relatórios (os números vêm prontos da API)

export const categoriesQuery = queryOptions({
  queryKey: ledgerKeys.categories,
  queryFn: async () => (await api.call(endpoints.categoriesList, { query: {} })).items,
  staleTime: 5 * 60_000,
});

export type MerchantFilters = Omit<ListMerchantsQuery, 'cursor' | 'limit' | 'includeDeleted'>;

/** Teto da API: a lista de entidades vem em páginas grandes (a ordenação local vale para o lote). */
export const MERCHANTS_PAGE = 200;

export function merchantsQuery(filters: MerchantFilters) {
  return infiniteQueryOptions({
    queryKey: ledgerKeys.merchants(filters),
    queryFn: ({ pageParam }) =>
      api.call(endpoints.merchantsList, {
        query: { ...filters, limit: MERCHANTS_PAGE, ...(pageParam ? { cursor: pageParam } : {}) },
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function merchantQuery(id: string) {
  return queryOptions({
    queryKey: ledgerKeys.merchant(id),
    queryFn: () => api.call(endpoints.merchantsGet, { params: { id } }),
    staleTime: 60_000,
    retry: (count, error) => !isNotFound(error) && count < 1,
  });
}

export function monthlyReportQuery(month: string) {
  return queryOptions({
    queryKey: ledgerKeys.monthly(month),
    queryFn: () => api.call(endpoints.reportsMonthly, { query: { month } }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function overviewReportQuery(until: string, months = 6) {
  return queryOptions({
    queryKey: ledgerKeys.overview(until, months),
    queryFn: async () =>
      (await api.call(endpoints.reportsOverview, { query: { until, months } })).months,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export function pixCreditCostQuery(month: string) {
  return queryOptions({
    queryKey: ledgerKeys.pixCost(month),
    queryFn: () => api.call(endpoints.reportsPixCreditCost, { query: { month } }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

// ---------------------------------------------------------------------------------------------
// Etapa 04: plano, metas do mês e Caixinha (só leitura; status, ritmo e previsão vêm da API)

export const planQuery = queryOptions({
  queryKey: ledgerKeys.plan,
  queryFn: async () => (await api.call(endpoints.planGet, {})).plan,
  staleTime: 60_000,
});

export function planHistoryQuery(months = 6) {
  return queryOptions({
    queryKey: ledgerKeys.planHistory(months),
    queryFn: async () => (await api.call(endpoints.planHistory, { query: { months } })).months,
    staleTime: 60_000,
  });
}

/** Todas as linhas vivas de metas (limites do seletor de mês e "existe meta?"). */
export const budgetsListQuery = queryOptions({
  queryKey: ledgerKeys.budgets,
  queryFn: async () => (await api.call(endpoints.budgetsList, { query: {} })).items,
  staleTime: 60_000,
});

export function budgetsStatusQuery(month: string) {
  return queryOptions({
    queryKey: ledgerKeys.budgetsStatus(month),
    queryFn: () => api.call(endpoints.budgetsStatus, { query: { month } }),
    // Troca de mês: as metas antigas ficam na tela (aria-busy) até as novas chegarem.
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
}

export const savingsGoalsQuery = queryOptions({
  queryKey: ledgerKeys.savingsGoals,
  queryFn: () => api.call(endpoints.savingsGoalsList, {}),
  staleTime: 60_000,
});

// ---------------------------------------------------------------------------------------------
// Etapa 05: sincronização automática com o MeuPluggy

/** Enquanto roda (ou antes da 1ª execução): consulta a cada ~60 s. */
const SYNC_POLL_ACTIVE_MS = 60_000;
/** Ligada e parada: consulta espaçada para pegar as execuções agendadas com a aba aberta. */
const SYNC_POLL_IDLE_MS = 10 * 60_000;

export const syncStatusQuery = queryOptions({
  queryKey: ledgerKeys.syncStatus,
  queryFn: () => api.call(endpoints.syncStatus, {}),
  staleTime: 30_000,
  // Falha aqui só tira a linha automática (a home cai na última importação de arquivo).
  retry: 1,
  refetchInterval: (query) => {
    const status = query.state.data;
    if (!status?.enabled) return false;
    return status.running || status.lastRun === null ? SYNC_POLL_ACTIVE_MS : SYNC_POLL_IDLE_MS;
  },
});

/** Grupo (1º nível) com as filhas, na ordem da API. */
export interface CategoryGroup {
  group: Category;
  children: Category[];
}

/**
 * Árvore das categorias vivas. `assignable` tira as de sistema (transferência, movimento de dívida,
 * encargos, estornos, a classificar): a web não atribui essas (design-system §5.8).
 */
export function categoryTree(categories: Category[], { assignable = false } = {}): CategoryGroup[] {
  const alive = categories.filter((c) => c.deletedAt === null);
  const keep = (c: Category) =>
    c.kind !== 'transfer' && c.kind !== 'debt' && (!assignable || c.systemKey === null);
  const groups = alive.filter((c) => c.parentId === null && keep(c));
  return groups.map((group) => ({
    group,
    children: alive.filter((c) => c.parentId === group.id && keep(c)),
  }));
}

/** 404 da API, ou id que nem passa no contrato (link velho, digitado à mão). */
export function isNotFound(error: unknown): boolean {
  if (error instanceof ApiError) return error.status === 404;
  return error instanceof ContractError && error.phase === 'request';
}

// ---------------------------------------------------------------------------------------------
// Derivações de apresentação

/** Nada importado: sem contas ou nenhuma com lançamentos. */
export function isEmptyLedger(accounts: Account[]): boolean {
  return accounts.reduce((sum, a) => sum + a.transactionCount, 0) === 0;
}

export function totalTransactions(accounts: Account[]): number {
  return accounts.reduce((sum, a) => sum + a.transactionCount, 0);
}

/** Principal do tipo; sem marcação, o primeiro. */
export function primaryAccount(accounts: Account[], kind: Account['kind']): Account | undefined {
  const ofKind = accounts.filter((a) => a.kind === kind);
  return ofKind.find((a) => a.isPrimary) ?? ofKind[0];
}

/** "Conta" / "Cartão" / "Caixinha" (nome curto na linha do lançamento). */
export function accountShortName(account: Account | undefined): string {
  if (!account) return '';
  if (account.kind === 'credit_card') return 'Cartão';
  if (account.kind === 'savings') return 'Caixinha';
  return 'Conta';
}

/**
 * Lançamento mais recente das contas, limitado a hoje (`null` sem lançamento): "lançamentos até
 * dd/mm" na legenda das metas.
 */
export function latestTransactionDate(accounts: Account[], today: string): string | null {
  let latest: string | null = null;
  for (const a of accounts) {
    const d = a.lastTransactionDate;
    if (d !== null && (latest === null || d > latest)) latest = d;
  }
  if (latest !== null && latest > today) return today;
  return latest;
}

export type InvoiceUiStatus = Invoice['status'] | 'overdue';

/** `closed` com vencimento já passado vira "Vencida" (derivado só na UI). */
export function invoiceUiStatus(
  invoice: Pick<Invoice, 'status' | 'dueDate'>,
  today = todayCivil(),
) {
  if (invoice.status === 'closed' && invoice.dueDate < today) return 'overdue' as const;
  return invoice.status;
}

/** Janela do pagamento depois do vencimento (mesma do backend, ADR 0013/regras). */
const PAYMENT_WINDOW_DAYS = 3;

/**
 * Fatura que um pagamento recebido no cartão quita: a do mesmo cartão com
 * `periodEnd < data ≤ dueDate + 3` (faturas.md). Só apresentação: o backend já atribui o pago.
 */
export function invoicePaidBy(
  tx: { accountId: string; date: string },
  invoices: Invoice[],
): Invoice | undefined {
  return invoices.find(
    (i) =>
      i.accountId === tx.accountId &&
      i.periodEnd < tx.date &&
      tx.date <= addDays(i.dueDate, PAYMENT_WINDOW_DAYS),
  );
}

/**
 * Fatura padrão de `/faturas`: a fechada não paga de vencimento mais antigo; senão a aberta;
 * senão a de vencimento mais recente.
 */
export function defaultInvoice(invoices: Invoice[]): Invoice | undefined {
  const byDueAsc = [...invoices].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  return (
    byDueAsc.find((i) => i.status === 'closed') ??
    byDueAsc.find((i) => i.status === 'open') ??
    byDueAsc.at(-1)
  );
}

/**
 * Próximas faturas (visão geral): as fechadas não pagas, a aberta e a primeira futura com
 * lançamentos, em vencimento crescente; no máximo 3.
 */
export function upcomingInvoices(invoices: Invoice[]): Invoice[] {
  const byDueAsc = [...invoices].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const closed = byDueAsc.filter((i) => i.status === 'closed');
  const open = byDueAsc.filter((i) => i.status === 'open');
  const future = byDueAsc.find((i) => i.status === 'future' && i.transactionCount > 0);
  return [...closed, ...open, ...(future ? [future] : [])].slice(0, 3);
}
