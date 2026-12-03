import { ApiError, AuthErrorCode, endpoints } from '@yufin/contracts';
import type { FastifyInstance } from 'fastify';
import type { Caller } from '../caller.ts';
import type { DbHandle } from '../db/client.ts';
import { registerEndpoint as route } from '../http/register-endpoint.ts';
import { importStatement, listImports } from '../services/import.ts';
import { type ImportDomain, importDomain } from '../services/import-domain.ts';
import {
  getInvoice,
  listAccounts,
  listInvoices,
  listTransactions,
  todayAt,
} from '../services/ledger-read.ts';
import {
  deleteTransaction,
  linkTransfer,
  unlinkTransfer,
  updateAccount,
  updateTransaction,
} from '../services/ledger-write.ts';
import { listOperations, undoOperation } from '../services/undo.ts';

export interface LedgerRouteDeps {
  db: DbHandle;
  clock: () => Date;
  /** Porta do domínio (padrão: `importDomain`; a A8 liga o domínio real). */
  domain?: ImportDomain;
}

/** O auth-gate já barra anônimos nas rotas `authenticated`; isto só estreita o tipo. */
export function need(caller: Caller | null): Caller {
  if (caller === null) {
    throw new ApiError(401, AuthErrorCode.UNAUTHENTICATED, 'Autenticação necessária.');
  }
  return caller;
}

/**
 * Rotas do livro-razão (Etapa 03, Marco A): contas, importações, faturas, lançamentos,
 * transferências e operações (undo). Toda mutação roda em `withOperation` com o canal do caller.
 */
export function registerLedgerRoutes(app: FastifyInstance, deps: LedgerRouteDeps): void {
  const db = deps.db.db;
  const domain = deps.domain ?? importDomain;

  // Contas
  route(app, endpoints.accountsList, async () => ({
    items: await listAccounts(db, todayAt(deps.clock())),
  }));
  route(app, endpoints.accountsUpdate, async ({ params, body }, { caller }) =>
    updateAccount(db, need(caller), params.id, body, todayAt(deps.clock())),
  );

  // Importações
  route(app, endpoints.importsCreate, async ({ body }, { caller }) =>
    importStatement(db, need(caller), body, domain),
  );
  route(app, endpoints.importsList, async ({ query }) => listImports(db, query));

  // Faturas
  route(app, endpoints.invoicesList, async ({ query }) => ({
    items: await listInvoices(db, query, todayAt(deps.clock()), domain),
  }));
  route(app, endpoints.invoicesGet, async ({ params }) =>
    getInvoice(db, params.id, todayAt(deps.clock()), domain),
  );

  // Lançamentos
  route(app, endpoints.transactionsList, async ({ query }) => listTransactions(db, query, domain));
  route(app, endpoints.transactionsUpdate, async ({ params, body }, { caller }) =>
    updateTransaction(db, need(caller), params.id, body),
  );
  route(app, endpoints.transactionsDelete, async ({ params }, { caller }) =>
    deleteTransaction(db, need(caller), params.id),
  );

  // Transferências
  route(app, endpoints.transfersLink, async ({ body }, { caller }) =>
    linkTransfer(db, need(caller), body.legIds),
  );
  route(app, endpoints.transfersUnlink, async ({ params }, { caller }) =>
    unlinkTransfer(db, need(caller), params.id),
  );

  // Operações
  route(app, endpoints.operationsList, async ({ query }) => listOperations(db, query));
  route(app, endpoints.operationsUndo, async ({ params, body }, { caller }) =>
    undoOperation(db, need(caller), params.id, body.dryRun),
  );
}
