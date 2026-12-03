import {
  type ApiClient,
  ApiError,
  type CreateImportBody,
  defineEndpoint,
  endpoints,
  type ImportCounts,
  type ListTransactionsQuery,
  type Transaction,
} from '@yufin/contracts';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { DbHandle } from '../src/db/client.ts';
import { createInternalApiClient } from '../src/http/internal-caller.ts';
import { nubankFixture } from './helpers/fixtures.ts';
import { createTestApp, createTestDbFactory, type TestApp } from './helpers/test-app.ts';

// Fechamento do Marco A (Etapa 03): importação idempotente, reconciliação e undo pela API, sobre
// PGlite (um banco clonado por teste) e só com as fixtures sintéticas do domínio. A matriz de
// casos dos parsers e do planejador fica no domínio; aqui só o encaixe ponta a ponta da rota.
// Deny-by-default das rotas novas: `http.test.ts` percorre todos os `endpoints` não públicos.

/** Vencimentos das fixtures (os nomes não seguem `Nubank_AAAA-MM-DD.csv`). */
const DUE_FECHADA = '2026-03-08';
const DUE_FUTURA = '2026-04-08';

let factory: Awaited<ReturnType<typeof createTestDbFactory>>;
let db: DbHandle;
let t: TestApp;
let api: ApiClient;

beforeAll(async () => {
  factory = await createTestDbFactory();
});
afterAll(async () => {
  await factory?.close();
});
beforeEach(async () => {
  db = await factory.next();
  t = await createTestApp({ db });
  api = createInternalApiClient(t.app, { channel: 'web', actor: 'yuri' });
});
afterEach(async () => {
  await t.close();
  await db.close();
});

function importFile(fileName: string, extra: Partial<CreateImportBody> = {}) {
  return api.call(endpoints.importsCreate, {
    body: { fileName, content: nubankFixture(fileName), ...extra },
  });
}
const importFatura = (name: string, dueDate: string) => importFile(name, { dueDate });

function counts(partial: Partial<ImportCounts>): ImportCounts {
  return {
    inserted: 0,
    restored: 0,
    updated: 0,
    unchanged: 0,
    removed: 0,
    skippedUserDeleted: 0,
    reconciled: 0,
    categorized: 0,
    merchantsCreated: 0,
    adopted: 0,
    ...partial,
  };
}

/** Todas as páginas de `transactions.list`. */
async function listAll(query: ListTransactionsQuery = {}): Promise<Transaction[]> {
  const out: Transaction[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.call(endpoints.transactionsList, {
      query: { limit: 200, ...query, ...(cursor ? { cursor } : {}) },
    });
    out.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return out;
}

// A Caixinha (kind savings) existe desde a migration 0007: "nada gravado" olha só as contas de extrato.
const statementAccounts = async () =>
  (await api.call(endpoints.accountsList, {})).items.filter((a) => a.kind !== 'savings');

const byDescription = (items: Transaction[], text: string) =>
  items.filter((tx) => tx.description.includes(text));

function only<T>(items: T[]): T {
  expect(items).toHaveLength(1);
  return items[0] as T;
}

/** Estado visível (sem apagados), sem carimbos que o undo pode mexer. */
async function visibleState() {
  const [accounts, invoices, txs] = await Promise.all([
    api.call(endpoints.accountsList, {}),
    api.call(endpoints.invoicesList, { query: {} }),
    listAll(),
  ]);
  return {
    accounts: accounts.items.map(({ id, kind, balance, transactionCount }) => ({
      id,
      kind,
      balance,
      transactionCount,
    })),
    invoices: invoices.items.map(({ id, totalCents, paidCents, transactionCount }) => ({
      id,
      totalCents,
      paidCents,
      transactionCount,
    })),
    transactions: txs
      .map(({ updatedAt: _u, ...rest }) => rest)
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}

async function apiError(promise: Promise<unknown>): Promise<ApiError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

const undo = (id: string, dryRun = false) =>
  api.call(endpoints.operationsUndo, { params: { id }, body: { dryRun } });

describe('importar e desfazer', () => {
  it('importar → listar → undo da importação volta exatamente ao estado anterior', async () => {
    await importFile('conta.csv');
    const before = await visibleState();
    expect(before.transactions).toHaveLength(7);

    const res = await importFatura('fatura-fechada.csv', DUE_FECHADA);
    // 10 entidades novas (Fulano de Tal já veio da conta); IOF e estorno ganham categoria de sistema.
    expect(res.counts).toEqual(
      counts({ inserted: 19, reconciled: 1, categorized: 2, merchantsCreated: 10 }),
    );
    expect(res.account).toMatchObject({ kind: 'credit_card', created: true });
    expect(res.invoice).toMatchObject({
      dueDate: DUE_FECHADA,
      periodStart: '2026-02-01',
      periodEnd: '2026-02-28',
      created: true,
    });
    const invoiceId = res.invoice?.id as string;
    expect(await listAll({ invoiceId })).toHaveLength(19);
    expect((await visibleState()).transactions).toHaveLength(26);

    const operationId = res.operationId as string;
    const done = await undo(operationId);
    expect(done).toMatchObject({ canUndo: true, blockingOperations: [] });
    expect(done.undoOperationId).not.toBeNull();

    expect(await visibleState()).toEqual(before);
    // Nada sumiu de verdade: os lançamentos ficam apagados com motivo `undo`.
    const deleted = (await listAll({ includeDeleted: 'true' })).filter((tx) => tx.deletedAt);
    expect(deleted).toHaveLength(19);
    expect(new Set(deleted.map((tx) => tx.deletedReason))).toEqual(new Set(['undo']));
    const batches = await api.call(endpoints.importsList, { query: {} });
    expect(batches.items.find((b) => b.operationId === operationId)?.undone).toBe(true);
  });

  it('reimportar depois do undo traz os mesmos lançamentos de volta (sem duplicar)', async () => {
    const first = await importFatura('fatura-fechada.csv', DUE_FECHADA);
    const ids = (await listAll()).map((tx) => tx.id).sort();
    await undo(first.operationId as string);
    const again = await importFatura('fatura-fechada.csv', DUE_FECHADA);
    expect(again.counts).toMatchObject({ inserted: 0, restored: 19 });
    expect((await listAll()).map((tx) => tx.id).sort()).toEqual(ids);
  });

  it('undo com operação posterior nas mesmas linhas → 409 UNDO_CONFLICT; dryRun diz o bloqueio', async () => {
    const res = await importFatura('fatura-fechada.csv', DUE_FECHADA);
    const padaria = only(byDescription(await listAll(), 'Padaria'));
    const edit = await api.call(endpoints.transactionsUpdate, {
      params: { id: padaria.id },
      body: { notes: 'café da manhã' },
    });

    const err = await apiError(undo(res.operationId as string));
    expect({ status: err.status, code: err.code }).toEqual({ status: 409, code: 'UNDO_CONFLICT' });
    expect(err.details).toMatchObject({
      blockingOperations: [{ id: edit.operationId, action: 'transactions.update' }],
    });

    const preview = await undo(res.operationId as string, true);
    expect(preview).toMatchObject({ dryRun: true, canUndo: false, undoOperationId: null });
    expect(preview.blockingOperations.map((o) => o.id)).toEqual([edit.operationId]);

    // Desfazendo da mais recente para a mais antiga, passa.
    await undo(edit.operationId);
    await expect(undo(res.operationId as string)).resolves.toMatchObject({ canUndo: true });
    expect(await listAll()).toHaveLength(0);
  });

  it('undo repetido → 409 ALREADY_UNDONE; undo de undo → 409 NOT_UNDOABLE', async () => {
    const res = await importFatura('fatura-futura.csv', DUE_FUTURA);
    const done = await undo(res.operationId as string);

    const again = await apiError(undo(res.operationId as string));
    expect({ status: again.status, code: again.code }).toEqual({
      status: 409,
      code: 'ALREADY_UNDONE',
    });
    const ofUndo = await apiError(undo(done.undoOperationId as string));
    expect({ status: ofUndo.status, code: ofUndo.code }).toEqual({
      status: 409,
      code: 'NOT_UNDOABLE',
    });
  });
});

describe('idempotência', () => {
  it('reimportar o mesmo arquivo dá 0 novas (fatura e conta)', async () => {
    await importFatura('fatura-fechada.csv', DUE_FECHADA);
    await importFile('conta.csv');
    const fatura = await importFatura('fatura-fechada.csv', DUE_FECHADA);
    expect(fatura.counts).toEqual(counts({ unchanged: 19 }));
    expect(fatura.invoice?.created).toBe(false);
    expect(fatura.account.created).toBe(false);
    const conta = await importFile('conta.csv');
    expect(conta.counts).toEqual(counts({ unchanged: 7 }));
    expect(await listAll()).toHaveLength(26);
  });

  it('CSV + OFX (com e sem tags de fechamento) do mesmo mês dão 0 novas; OFX grava a âncora', async () => {
    const csv = await importFile('conta.csv');
    expect(csv.counts.inserted).toBe(7);
    expect(csv.balanceAnchor).toBeNull();

    const ofx = await importFile('conta.ofx');
    expect(ofx.format).toBe('ofx');
    expect(ofx.counts).toEqual(counts({ unchanged: 7 }));
    expect(ofx.balanceAnchor).toEqual({ date: '2026-02-28', cents: 611234 });

    const sgml = await importFile('conta-sem-fechamento.ofx');
    expect(sgml.counts).toEqual(counts({ unchanged: 7 }));

    const [account] = (await api.call(endpoints.accountsList, {})).items;
    expect(account).toMatchObject({ kind: 'checking', transactionCount: 7 });
    expect(account?.balance?.cents).toBe(611234);
  });

  it('4 linhas idênticas na fatura dão 4 lançamentos', async () => {
    await importFatura('fatura-fechada.csv', DUE_FECHADA);
    const cafes = byDescription(await listAll({ q: 'cafe exemplo' }), 'Cafe Exemplo');
    expect(cafes).toHaveLength(4);
    expect(new Set(cafes.map((tx) => tx.id)).size).toBe(4);
    expect(cafes.every((tx) => tx.amountCents === -800 && tx.date === '2026-02-15')).toBe(true);
  });

  it('fatura futura reexportada: parcela redatada mantém a linha (e as notas); o que sumiu vai para soft delete', async () => {
    const first = await importFatura('fatura-futura.csv', DUE_FUTURA);
    expect(first.counts).toEqual(counts({ inserted: 4, merchantsCreated: 4 }));
    const parcela = only(byDescription(await listAll(), 'Loja Parcelada'));
    expect(parcela).toMatchObject({ date: '2026-03-06', installment: { index: 4, count: 10 } });
    await api.call(endpoints.transactionsUpdate, {
      params: { id: parcela.id },
      body: { notes: 'parcela da geladeira' },
    });

    const re = await importFatura('fatura-futura-reexportada.csv', DUE_FUTURA);
    expect(re.invoice?.id).toBe(first.invoice?.id);
    // Farmácia é entidade nova.
    expect(re.counts).toEqual(
      counts({ inserted: 1, updated: 2, unchanged: 1, removed: 1, merchantsCreated: 1 }),
    );

    const visible = await listAll({ invoiceId: re.invoice?.id as string });
    expect(visible).toHaveLength(4);
    expect(only(byDescription(visible, 'Loja Parcelada'))).toMatchObject({
      id: parcela.id,
      date: '2026-03-01',
      notes: 'parcela da geladeira',
    });
    expect(byDescription(visible, 'Assinatura Exemplo')).toHaveLength(0);
    const sumiu = only(
      byDescription(await listAll({ includeDeleted: 'true' }), 'Assinatura Exemplo'),
    );
    expect(sumiu.deletedReason).toBe('import_replaced');

    // Estável: a mesma reexportação de novo não muda nada.
    const again = await importFatura('fatura-futura-reexportada.csv', DUE_FUTURA);
    expect(again.counts).toEqual(counts({ unchanged: 4 }));
  });

  it('linha apagada pelo usuário não volta na reimportação', async () => {
    await importFatura('fatura-fechada.csv', DUE_FECHADA);
    const padaria = only(byDescription(await listAll(), 'Padaria'));
    const del = await api.call(endpoints.transactionsDelete, { params: { id: padaria.id } });
    expect(del.transaction.deletedReason).toBe('user');

    const re = await importFatura('fatura-fechada.csv', DUE_FECHADA);
    expect(re.counts).toEqual(counts({ unchanged: 18, skippedUserDeleted: 1 }));
    expect(byDescription(await listAll(), 'Padaria')).toHaveLength(0);
    const still = only(byDescription(await listAll({ includeDeleted: 'true' }), 'Padaria'));
    expect(still).toMatchObject({ id: padaria.id, deletedReason: 'user' });
  });
});

describe('reconciliação', () => {
  it.each([
    ['conta antes da fatura', ['conta', 'fatura']],
    ['fatura antes da conta', ['fatura', 'conta']],
  ] as const)('pagamento de fatura vira transferência pareada (%s)', async (_label, order) => {
    const reconciled: number[] = [];
    for (const which of order) {
      const res =
        which === 'conta'
          ? await importFile('conta.csv')
          : await importFatura('fatura-fechada.csv', DUE_FECHADA);
      reconciled.push(res.counts.reconciled);
    }
    expect(reconciled).toEqual([0, 1]);

    const legs = (await listAll({ kind: 'transfer' })).filter(
      (tx) => tx.lineClass === 'invoice_payment',
    );
    expect(legs.map((tx) => tx.amountCents).sort((a, b) => a - b)).toEqual([-250000, 250000]);
    const [a, b] = legs;
    expect(a?.transferId).not.toBeNull();
    expect(a?.transferId).toBe(b?.transferId);
    expect(a?.accountId).not.toBe(b?.accountId);
  });
});

describe('recusas da importação', () => {
  it('formato desconhecido → 422 IMPORT_FORMAT_UNKNOWN, nada gravado', async () => {
    const err = await apiError(
      api.call(endpoints.importsCreate, {
        body: { fileName: 'planilha.csv', content: 'nome,valor\nfulano,10\n' },
      }),
    );
    expect({ status: err.status, code: err.code }).toEqual({
      status: 422,
      code: 'IMPORT_FORMAT_UNKNOWN',
    });
    expect(await statementAccounts()).toEqual([]);
  });

  it('CSV do cartão sem vencimento no nome nem dueDate → 422 IMPORT_DUE_DATE_REQUIRED', async () => {
    const err = await apiError(importFile('fatura-fechada.csv'));
    expect({ status: err.status, code: err.code }).toEqual({
      status: 422,
      code: 'IMPORT_DUE_DATE_REQUIRED',
    });
  });

  it('mais de 5 000 linhas → 422 IMPORT_INVALID', async () => {
    const content = `date,title,amount\n${'2026-02-15,Cafe Exemplo,"8,00"\n'.repeat(5001)}`;
    const err = await apiError(
      api.call(endpoints.importsCreate, {
        body: { fileName: 'Nubank_2026-03-08.csv', content },
      }),
    );
    expect({ status: err.status, code: err.code }).toEqual({ status: 422, code: 'IMPORT_INVALID' });
    expect(err.details).toMatchObject({ max: 5000 });
    expect(await statementAccounts()).toEqual([]);
  });

  it('conteúdo acima de 512 KiB → 400 VALIDATION no contrato (antes do parser)', async () => {
    // O client tipado barraria antes de enviar: endpoint com o mesmo caminho e corpo livre.
    const raw = defineEndpoint({
      ...endpoints.importsCreate,
      body: z.object({ fileName: z.string(), content: z.string() }),
    });
    const content = `date,title,amount\n${'x'.repeat(512 * 1024)}`;
    const err = await apiError(api.call(raw, { body: { fileName: 'grande.csv', content } }));
    expect({ status: err.status, code: err.code }).toEqual({ status: 400, code: 'VALIDATION' });
  });
});

describe('demais rotas novas: 1 caminho feliz + 1 erro', () => {
  async function paymentLegs() {
    return (await listAll({ kind: 'transfer' })).filter((tx) => tx.lineClass === 'invoice_payment');
  }

  it('transfers: unlink volta as pernas a regular; link pareia de novo; perna já pareada → 409 TRANSFER_LINKED', async () => {
    await importFile('conta.csv');
    await importFatura('fatura-fechada.csv', DUE_FECHADA);
    const [a, b] = await paymentLegs();
    const unlinked = await api.call(endpoints.transfersUnlink, {
      params: { id: a?.transferId as string },
    });
    expect(unlinked.legs.map((l) => [l.kind, l.transferId])).toEqual([
      ['regular', null],
      ['regular', null],
    ]);

    const legIds: [string, string] = [a?.id as string, b?.id as string];
    const linked = await api.call(endpoints.transfersLink, { body: { legIds } });
    expect(
      linked.legs.every((l) => l.kind === 'transfer' && l.transferId === linked.transferId),
    ).toBe(true);
    const err = await apiError(api.call(endpoints.transfersLink, { body: { legIds } }));
    expect({ status: err.status, code: err.code }).toEqual({
      status: 409,
      code: 'TRANSFER_LINKED',
    });
  });

  it('accounts.update: limite no cartão ok; campo de cartão na conta corrente → 400', async () => {
    await importFile('conta.csv');
    await importFatura('fatura-fechada.csv', DUE_FECHADA);
    const { items } = await api.call(endpoints.accountsList, {});
    const card = items.find((acc) => acc.kind === 'credit_card');
    const checking = items.find((acc) => acc.kind === 'checking');
    const res = await api.call(endpoints.accountsUpdate, {
      params: { id: card?.id as string },
      body: { creditLimitCents: 500_000 },
    });
    expect(res.account).toMatchObject({ creditLimitCents: 500_000, dueDay: 8 });
    const err = await apiError(
      api.call(endpoints.accountsUpdate, {
        params: { id: checking?.id as string },
        body: { dueDay: 10 },
      }),
    );
    expect(err.status).toBe(400);
  });

  it('invoices.get de id inexistente e transactions.update de id inexistente → 404', async () => {
    const missing = '0192f000-0000-7000-8000-000000000999';
    const inv = await apiError(api.call(endpoints.invoicesGet, { params: { id: missing } }));
    const tx = await apiError(
      api.call(endpoints.transactionsUpdate, { params: { id: missing }, body: { notes: 'x' } }),
    );
    expect([inv.status, tx.status]).toEqual([404, 404]);
  });
});
