import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { type ApiClient, ApiError, endpoints, SyncErrorCode } from '@yufin/contracts';
import { createYufinMcp } from '@yufin/mcp';
import { sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../src/db/client.ts';
import { createInternalApiClient } from '../src/http/internal-caller.ts';
import {
  createPluggyClient,
  type PluggyAccount,
  type PluggyBill,
  type PluggyClient,
  PluggyError,
  type PluggyInvestment,
  type PluggyItem,
  type PluggyTransaction,
} from '../src/integrations/pluggy/client.ts';
import { recordSyncState, type StoredSyncState } from '../src/services/sync.ts';
import {
  createSyncRuntime,
  nextSyncSlot,
  type SyncRuntime,
  type SyncRuntimeDeps,
  type SyncTimers,
} from '../src/services/sync-runtime.ts';
import { normalizeInstant } from '../src/services/zoned-time.ts';
import { createTestApp, createTestDbFactory, FIXED_NOW, type TestApp } from './helpers/test-app.ts';

// Sincronização com o MeuPluggy (Etapa 05, ADR 0017) sobre PGlite com client do Pluggy falso.
// Dados 100% fictícios (FULANO, PADARIA EXEMPLO); nenhum valor real.

const PLUGGY = {
  clientId: 'client-id-falso',
  clientSecret: 'segredo-falso-0123456789',
  itemId: 'item-falso-1',
};

const CONTA_CSV = [
  'Data,Valor,Identificador,Descrição',
  '10/09/2026,-50.00,aaaaaaaa-0000-4000-8000-000000000001,Compra no débito - PADARIA EXEMPLO',
  '15/09/2026,-120.00,aaaaaaaa-0000-4000-8000-000000000002,Transferência enviada pelo Pix - FULANO DE TAL - •••.123.456-•• - BANCO EXEMPLO (0001) Agência: 1 Conta: 1-0',
].join('\n');

interface FakeData {
  item: PluggyItem;
  accounts: PluggyAccount[];
  txs: Record<string, PluggyTransaction[]>;
  bills: PluggyBill[];
  investments: PluggyInvestment[];
}

function fakeData(): FakeData {
  return {
    item: { id: PLUGGY.itemId, status: 'UPDATED' },
    accounts: [
      { id: 'acc-bank', type: 'BANK', subtype: 'CHECKING_ACCOUNT', balance: 1000.5 },
      { id: 'acc-card', type: 'CREDIT', subtype: 'CREDIT_CARD', creditData: { creditLimit: 5000 } },
    ],
    txs: {
      'acc-bank': [
        tx('p-1', '2026-09-10T15:00:00.000Z', 50, 'DEBIT', 'Compra no débito|PADARIA EXEMPLO'),
        tx(
          'p-2',
          '2026-09-15T15:00:00.000Z',
          120,
          'DEBIT',
          'Transferência enviada|FULANO DE TAL',
          'PIX',
        ),
        tx('p-3', '2026-09-20T15:00:00.000Z', 30, 'DEBIT', 'Compra no débito|MERCADO EXEMPLO'),
      ],
      'acc-card': [
        {
          ...tx('c-1', '2026-09-12T03:00:00.000Z', 80, 'DEBIT', 'Mercado Exemplo'),
          creditCardMetadata: { billPostDate: '2026-09-12', billId: null },
        },
      ],
    },
    bills: [],
    investments: [{ id: 'inv-1', balance: 1234.56, status: 'ACTIVE' }],
  };
}

function tx(
  id: string,
  date: string,
  amount: number,
  type: 'DEBIT' | 'CREDIT',
  description: string,
  operationType?: string,
): PluggyTransaction {
  return {
    id,
    date,
    amount: type === 'DEBIT' ? -amount : amount,
    type,
    description,
    descriptionRaw: description,
    currencyCode: 'BRL',
    status: 'POSTED',
    ...(operationType ? { operationType } : {}),
  };
}

function fakeClient(data: FakeData, gate?: Promise<void>): PluggyClient & { calls: number } {
  const client = {
    calls: 0,
    async getItem() {
      client.calls++;
      if (gate) await gate;
      return data.item;
    },
    listAccounts: async () => data.accounts,
    listTransactions: async ({ accountId }: { accountId: string }) => data.txs[accountId] ?? [],
    listBills: async () => data.bills,
    listInvestments: async () => data.investments,
  };
  return client;
}

let factory: Awaited<ReturnType<typeof createTestDbFactory>>;
let db: DbHandle;
let t: TestApp | undefined;
let api: ApiClient;
let data: FakeData;

async function start(
  client: PluggyClient | null,
  timers?: SyncTimers,
  extra: Partial<SyncRuntimeDeps> = {},
): Promise<SyncRuntime> {
  const sync = createSyncRuntime({
    db: db.db,
    pluggy: client === null ? null : PLUGGY,
    clock: () => FIXED_NOW,
    ...(client === null ? {} : { client }),
    ...(timers ? { timers } : {}),
    ...extra,
  });
  t = await createTestApp({ db, sync });
  api = createInternalApiClient(t.app, { channel: 'web', actor: 'yuri' });
  return sync;
}

beforeAll(async () => {
  factory = await createTestDbFactory();
});
afterAll(async () => {
  await factory?.close();
});
beforeEach(async () => {
  db = await factory.next();
  data = fakeData();
});
afterEach(async () => {
  await t?.close();
  t = undefined;
  await db.close();
});

describe('sync com o Pluggy', () => {
  it('desligada: status enabled false e run 503 SYNC_DISABLED', async () => {
    await start(null);
    const status = await api.call(endpoints.syncStatus, {});
    expect(status).toMatchObject({
      enabled: false,
      running: false,
      lastRun: null,
      nextRunAt: null,
    });
    const err = await api.call(endpoints.syncRun, { body: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 503, code: SyncErrorCode.SYNC_DISABLED });
  });

  it('1ª sync adota o histórico do CSV, insere o novo, grava saldo, Caixinha e limite', async () => {
    await start(fakeClient(data));
    await api.call(endpoints.importsCreate, {
      body: { fileName: 'NU_1_01SET2026_30SET2026.csv', content: CONTA_CSV },
    });

    const dry = await api.call(endpoints.syncRun, { body: { dryRun: true } });
    expect(dry).toMatchObject({ dryRun: true, operationId: null, batchId: null });
    expect(dry.counts).toMatchObject({ adopted: 2, inserted: 2 });

    const first = await api.call(endpoints.syncRun, { body: {} });
    expect(first.window).toEqual({ from: '2026-06-01', to: '2026-09-30' });
    expect(first.counts).toMatchObject({ adopted: 2, inserted: 2, updated: 0 });
    expect(first.operationId).not.toBeNull();

    const txs = await api.call(endpoints.transactionsList, { query: { limit: 200 } });
    expect(txs.items).toHaveLength(4); // 2 do CSV (adotadas) + 1 conta + 1 cartão

    const accounts = await api.call(endpoints.accountsList, {});
    const checking = accounts.items.find((a) => a.kind === 'checking');
    const card = accounts.items.find((a) => a.kind === 'credit_card');
    const savings = accounts.items.find((a) => a.kind === 'savings');
    expect(checking?.balance?.anchor).toMatchObject({ cents: 100050, source: 'pluggy' });
    expect(card?.creditLimitCents).toBe(500000);
    expect(savings?.balance?.anchor).toMatchObject({ cents: 123456, source: 'pluggy' });

    const status = await api.call(endpoints.syncStatus, {});
    expect(status).toMatchObject({
      enabled: true,
      itemStatus: 'UPDATED',
      lastRun: { status: 'ok', trigger: 'manual', errorCode: null },
      lastTransactionDate: '2026-09-20',
    });
    expect(status.lastSuccessAt).not.toBeNull();

    // 2ª execução: nada novo, nada gravado.
    const second = await api.call(endpoints.syncRun, { body: {} });
    expect(second.counts).toMatchObject({ inserted: 0, adopted: 0, updated: 0, unchanged: 4 });
    expect(second.operationId).toBeNull();

    // Lote no imports.list e undo da 1ª.
    const batches = await api.call(endpoints.importsList, { query: {} });
    expect(batches.items.filter((b) => b.format === 'pluggy').length).toBeGreaterThan(0);
    const undo = await api.call(endpoints.operationsUndo, {
      params: { id: first.operationId as string },
      body: {},
    });
    expect(undo.canUndo).toBe(true);
    const after = await api.call(endpoints.transactionsList, { query: { limit: 200 } });
    expect(after.items).toHaveLength(2);
  });

  it('arquivo importado depois da sync adota as linhas do Pluggy (sem duplicar)', async () => {
    await start(fakeClient(data));
    await api.call(endpoints.syncRun, { body: {} });
    const res = await api.call(endpoints.importsCreate, {
      body: { fileName: 'NU_1_01SET2026_30SET2026.csv', content: CONTA_CSV },
    });
    expect(res.counts).toMatchObject({ adopted: 2, inserted: 0 });
    const txs = await api.call(endpoints.transactionsList, { query: { limit: 200 } });
    expect(txs.items).toHaveLength(4);
    // A sync seguinte não mexe nas adotadas pelo arquivo.
    const again = await api.call(endpoints.syncRun, { body: {} });
    expect(again.counts).toMatchObject({ inserted: 0, updated: 0, unchanged: 4 });
  });

  it('lançamento alterado no Pluggy é atualizado', async () => {
    await start(fakeClient(data));
    await api.call(endpoints.syncRun, { body: {} });
    const bank = data.txs['acc-bank'] as PluggyTransaction[];
    bank[2] = { ...(bank[2] as PluggyTransaction), amount: -35 };
    const again = await api.call(endpoints.syncRun, { body: {} });
    expect(again.counts).toMatchObject({ updated: 1, inserted: 0 });
  });

  it('pendente do cartão entra; id trocado no Pluggy re-liga a mesma linha, sem duplicar', async () => {
    const card = data.txs['acc-card'] as PluggyTransaction[];
    card.push({
      ...tx('c-pend', '2026-09-27T15:00:00.000Z', 45.9, 'DEBIT', 'Padaria Exemplo'),
      status: 'PENDING',
      creditCardMetadata: { billPostDate: '2026-09-27', billId: null },
    });
    await start(fakeClient(data));
    const first = await api.call(endpoints.syncRun, { body: {} });
    expect(first.counts).toMatchObject({ inserted: 5, updated: 0 }); // 3 conta + 2 cartão
    expect(first.warnings.map((w) => w.code)).not.toContain('PLUGGY_PENDING_SKIPPED');

    // Confirmado com outro id (e 1 centavo de diferença): mesma linha, só re-ligada.
    card[1] = {
      ...tx('c-posted', '2026-09-27T15:00:00.000Z', 45.91, 'DEBIT', 'Padaria Exemplo'),
      creditCardMetadata: { billPostDate: '2026-09-27', billId: null },
    };
    const second = await api.call(endpoints.syncRun, { body: {} });
    expect(second.counts).toMatchObject({ inserted: 0, adopted: 0, updated: 1 });
    const txs = await api.call(endpoints.transactionsList, { query: { limit: 200 } });
    expect(txs.items).toHaveLength(5);
    expect(txs.items.filter((t) => t.amountCents === -4591)).toHaveLength(1);

    // Sumiu de vez (pendente cancelado): aviso, nada apagado (a sync é aditiva).
    card.pop();
    const third = await api.call(endpoints.syncRun, { body: {} });
    expect(third.counts).toMatchObject({ inserted: 0, updated: 0 });
    expect(third.warnings.map((w) => w.code)).toContain('PLUGGY_LINE_VANISHED');
    const still = await api.call(endpoints.transactionsList, { query: { limit: 200 } });
    expect(still.items).toHaveLength(5);
  });

  it('Caixinha soma só os investimentos da Nu Financeira', async () => {
    data.investments = [
      { id: 'inv-1', balance: 100, status: 'ACTIVE', issuer: 'Nu Financeira S.A.' },
      { id: 'inv-2', balance: 900, status: 'ACTIVE', issuer: 'Banco Exemplo S.A.' },
      { id: 'inv-3', balance: 0, status: 'TOTAL_WITHDRAWAL', issuer: 'Nu Financeira S.A.' },
    ];
    await start(fakeClient(data));
    await api.call(endpoints.syncRun, { body: {} });
    const accounts = await api.call(endpoints.accountsList, {});
    const savings = accounts.items.find((a) => a.kind === 'savings');
    expect(savings?.balance?.anchor).toMatchObject({ cents: 10000, source: 'pluggy' });
  });

  it('execução concorrente → 409 SYNC_RUNNING', async () => {
    let release = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    await start(fakeClient(data, gate));
    const a = api.call(endpoints.syncRun, { body: {} });
    await new Promise((r) => setTimeout(r, 20));
    const b = await api.call(endpoints.syncRun, { body: {} }).catch((e) => e);
    expect(b).toMatchObject({ status: 409, code: SyncErrorCode.SYNC_RUNNING });
    release();
    await a;
  });

  it('401 do Pluggy vira PLUGGY_AUTH_FAILED no status, sem vazar o segredo', async () => {
    const client = fakeClient(data);
    client.getItem = async () => {
      throw new PluggyError('PLUGGY_AUTH_FAILED', '/auth', 401);
    };
    await start(client);
    const err = await api.call(endpoints.syncRun, { body: {} }).catch((e) => e);
    expect(err).toMatchObject({ status: 502, code: SyncErrorCode.PLUGGY_AUTH_FAILED });
    expect(JSON.stringify(err)).not.toContain(PLUGGY.clientSecret);
    const status = await api.call(endpoints.syncStatus, {});
    expect(status.lastRun).toMatchObject({ status: 'error', errorCode: 'PLUGGY_AUTH_FAILED' });
    expect(JSON.stringify(status)).not.toContain(PLUGGY.clientSecret);
  });

  it('item com LOGIN_ERROR → PLUGGY_CONSENT_REQUIRED e itemStatus gravado', async () => {
    data.item = { id: PLUGGY.itemId, status: 'LOGIN_ERROR' };
    await start(fakeClient(data));
    const err = await api.call(endpoints.syncRun, { body: {} }).catch((e) => e);
    expect(err).toMatchObject({ code: SyncErrorCode.PLUGGY_CONSENT_REQUIRED });
    const status = await api.call(endpoints.syncStatus, {});
    expect(status).toMatchObject({ itemStatus: 'LOGIN_ERROR', lastRun: { status: 'error' } });
  });

  it('agendador: roda no boot (estado vazio) e reagenda para o próximo horário', async () => {
    const queue: Array<{ fn: () => void; ms: number }> = [];
    const timers: SyncTimers = {
      setTimeout: (fn, ms) => {
        queue.push({ fn, ms });
        return queue.length;
      },
      clearTimeout: () => {},
    };
    const client = fakeClient(data);
    const sync = await start(client, timers);
    await sync.startScheduler();
    expect(queue[0]?.ms).toBe(2 * 60 * 1000);
    queue[0]?.fn();
    await new Promise((r) => setTimeout(r, 300));
    expect(client.calls).toBe(1);
    const status = await api.call(endpoints.syncStatus, {});
    expect(status.lastRun).toMatchObject({ status: 'ok', trigger: 'boot' });
    expect(queue).toHaveLength(2);
  });
});

describe('horários e client', () => {
  it('nextSyncSlot: 07, 13 e 19 h de São Paulo', () => {
    // 30/09 23:59:59 em SP → 01/10 07:00 SP = 10:00Z.
    expect(nextSyncSlot(FIXED_NOW).toISOString()).toBe('2026-10-01T10:00:00.000Z');
    expect(nextSyncSlot(new Date('2026-10-01T10:00:00.000Z')).toISOString()).toBe(
      '2026-10-01T16:00:00.000Z',
    );
    expect(nextSyncSlot(new Date('2026-10-01T16:30:00.000Z')).toISOString()).toBe(
      '2026-10-01T22:00:00.000Z',
    );
  });

  it('client: /v2/transactions pagina por cursor sem pageSize (o Pluggy recusa com 400)', async () => {
    const queries: string[] = [];
    const fakeFetch = (async (input: URL | string) => {
      const url = new URL(String(input));
      if (url.pathname === '/auth') return Response.json({ apiKey: 'chave' });
      queries.push([...url.searchParams.keys()].sort().join(','));
      if (url.searchParams.has('pageSize')) {
        return Response.json({ message: 'property pageSize should not exist' }, { status: 400 });
      }
      const after = url.searchParams.get('after');
      const page = (id: string) => tx(id, '2026-09-10T15:00:00.000Z', 1, 'DEBIT', 'X');
      return after === null
        ? Response.json({ results: [page('t-1')], next: '?after=cursor-2' })
        : Response.json({ results: [page('t-2')], next: null });
    }) as typeof fetch;
    const client = createPluggyClient({
      clientId: PLUGGY.clientId,
      clientSecret: PLUGGY.clientSecret,
      fetch: fakeFetch,
      sleep: async () => {},
    });
    const list = await client.listTransactions({
      accountId: 'acc-bank',
      dateFrom: '2026-09-01',
      dateTo: '2026-09-30',
    });
    expect(list.map((t) => t.id)).toEqual(['t-1', 't-2']);
    expect(queries).toEqual(['accountId,dateFrom,dateTo', 'accountId,after,dateFrom,dateTo']);
  });

  it('client: reautentica no 401, repete no 503 e nunca expõe a chave', async () => {
    const seen: string[] = [];
    let auths = 0;
    let first503 = true;
    const fakeFetch = (async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      seen.push(url.pathname);
      if (url.pathname === '/auth') {
        auths++;
        return Response.json({ apiKey: `chave-${auths}` });
      }
      const key = new Headers(init?.headers).get('x-api-key');
      if (key === 'chave-1') return new Response('{}', { status: 401 });
      if (first503) {
        first503 = false;
        return new Response('{}', { status: 503 });
      }
      return Response.json({ id: 'item-falso-1', status: 'UPDATED' });
    }) as typeof fetch;
    const client = createPluggyClient({
      clientId: PLUGGY.clientId,
      clientSecret: PLUGGY.clientSecret,
      fetch: fakeFetch,
      sleep: async () => {},
    });
    const item = await client.getItem('item-falso-1');
    expect(item.status).toBe('UPDATED');
    expect(auths).toBe(2);

    const failing = createPluggyClient({
      clientId: PLUGGY.clientId,
      clientSecret: PLUGGY.clientSecret,
      fetch: (async () => new Response('{"secret":"x"}', { status: 401 })) as typeof fetch,
      sleep: async () => {},
    });
    const err = await failing.getItem('item-falso-1').catch((e) => e);
    expect(err).toBeInstanceOf(PluggyError);
    expect(err).toMatchObject({ code: 'PLUGGY_AUTH_FAILED' });
    expect(String(err.message)).not.toContain(PLUGGY.clientSecret);
  });
});

// ---------------------------------------------------------------------------------------------
// Fechamento da Etapa 05 (QA): adoção nos dois sentidos, diff de fatura, segredo, agendador,
// Caixinha/metas e o fio MCP → API → sync. Dados fictícios.

const FATURA_OUT = 'Nubank_2026-10-08.csv';
const cardCsv = (...rows: string[]) => ['date,title,amount', ...rows].join('\n');
const cardLine = (id: string, billPostDate: string, amount: number, title: string) => ({
  ...tx(id, `${billPostDate}T15:00:00.000Z`, amount, 'DEBIT', title),
  creditCardMetadata: { billPostDate, billId: null },
});

async function cardItems() {
  const accounts = await api.call(endpoints.accountsList, {});
  const card = accounts.items.find((a) => a.kind === 'credit_card');
  const list = await api.call(endpoints.transactionsList, {
    query: { accountId: card?.id as string, limit: 200 },
  });
  return list.items;
}

describe('fechamento: adoção por par único (passe 5) nos dois sentidos', () => {
  it('sync sobre a fatura do CSV: par único a 7 dias e 1 centavo é adotado; dois candidatos → insere', async () => {
    data.txs['acc-bank'] = [];
    data.txs['acc-card'] = [
      cardLine('c-unico', '2026-09-10', 100.01, 'Loja Nova Exemplo'),
      cardLine('c-ambiguo', '2026-09-09', 55, 'Outra Loja Exemplo'),
    ];
    await start(fakeClient(data));
    await api.call(endpoints.importsCreate, {
      body: {
        fileName: FATURA_OUT,
        content: cardCsv(
          '2026-09-03,Loja Antiga Exemplo,"100,00"',
          '2026-09-02,Loja Um Exemplo,"55,00"',
          '2026-09-04,Loja Dois Exemplo,"55,00"',
        ),
      },
    });

    const run = await api.call(endpoints.syncRun, { body: {} });
    expect(run.counts).toMatchObject({ adopted: 1, inserted: 1, updated: 0 });
    expect(run.warnings.map((w) => w.code)).toContain('POSSIBLE_DUPLICATE');

    const items = await cardItems();
    expect(items).toHaveLength(4);
    // A adotada mantém o que veio do arquivo (data, valor e texto).
    const adopted = items.filter((i) => i.description === 'Loja Antiga Exemplo');
    expect(adopted).toMatchObject([{ date: '2026-09-03', amountCents: -10000 }]);
    expect(items.filter((i) => i.amountCents === -10001)).toHaveLength(0);

    // Reexecutar não oscila: diferença de 1 centavo é arredondamento, não "valor mudou".
    const again = await api.call(endpoints.syncRun, { body: {} });
    expect(again.counts).toMatchObject({ inserted: 0, adopted: 0, updated: 0, unchanged: 2 });
  });

  it('POST /api/imports depois da sync: a fatura do arquivo adota a linha do Pluggy por par único', async () => {
    data.txs['acc-bank'] = [];
    data.txs['acc-card'] = [cardLine('c-unico', '2026-09-10', 100.01, 'Loja Nova Exemplo')];
    await start(fakeClient(data));
    const first = await api.call(endpoints.syncRun, { body: {} });
    expect(first.counts).toMatchObject({ inserted: 1 });

    const res = await api.call(endpoints.importsCreate, {
      body: { fileName: FATURA_OUT, content: cardCsv('2026-09-03,Loja Antiga Exemplo,"100,00"') },
    });
    expect(res.counts).toMatchObject({ adopted: 1, inserted: 0, removed: 0 });
    const items = await cardItems();
    expect(items).toMatchObject([
      { date: '2026-09-03', amountCents: -10000, description: 'Loja Antiga Exemplo' },
    ]);

    const again = await api.call(endpoints.syncRun, { body: {} });
    expect(again.counts).toMatchObject({ inserted: 0, adopted: 0, updated: 0, unchanged: 1 });
    expect(await cardItems()).toHaveLength(1);
  });
});

describe('fechamento: fatura por diff do arquivo', () => {
  it('reimportar a fatura remove a linha do arquivo que sumiu, mas não as ligadas ao Pluggy', async () => {
    data.txs['acc-bank'] = [];
    data.txs['acc-card'] = [
      cardLine('c-1', '2026-09-12', 80, 'Mercado Exemplo'), // só no Pluggy: inserida
      cardLine('c-b', '2026-09-05', 20, 'Loja B Exemplo'), // também no arquivo: adotada
    ];
    await start(fakeClient(data));
    await api.call(endpoints.importsCreate, {
      body: {
        fileName: FATURA_OUT,
        content: cardCsv(
          '2026-09-03,Loja A Exemplo,"10,00"',
          '2026-09-05,Loja B Exemplo,"20,00"',
          '2026-09-07,Loja C Exemplo,"30,00"',
        ),
      },
    });
    const run = await api.call(endpoints.syncRun, { body: {} });
    expect(run.counts).toMatchObject({ inserted: 1, adopted: 1 });
    expect(await cardItems()).toHaveLength(4);

    // Reexportação da mesma fatura só com a "Loja A": o diff tira a C (só do arquivo), mas não a
    // B (do arquivo, adotada pelo Pluggy) nem o Mercado (só do Pluggy).
    const res = await api.call(endpoints.importsCreate, {
      body: { fileName: FATURA_OUT, content: cardCsv('2026-09-03,Loja A Exemplo,"10,00"') },
    });
    expect(res.counts).toMatchObject({ removed: 1, inserted: 0, adopted: 0 });
    const alive = (await cardItems()).map((i) => i.description).sort();
    expect(alive).toEqual(['Loja A Exemplo', 'Loja B Exemplo', 'Mercado Exemplo']);
  });
});

describe('fechamento: segredo do Pluggy', () => {
  it('401 com o client real (fetch falso): nada do segredo em resposta, estado, log, operations nem audit_log', async () => {
    const authBodies: string[] = [];
    const fakeFetch = (async (input: URL | string, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === '/auth') {
        authBodies.push(String(init?.body ?? ''));
        // Um Pluggy hostil ecoando o segredo no corpo do erro.
        return Response.json(
          { message: `clientSecret ${PLUGGY.clientSecret} inválido` },
          { status: 401 },
        );
      }
      return Response.json({ message: 'inesperado' }, { status: 500 });
    }) as typeof fetch;
    const logs: string[] = [];
    const dump = (o: unknown) =>
      JSON.stringify(o, (_k, v) =>
        v instanceof Error ? { ...v, message: v.message, stack: v.stack } : v,
      );
    const log = {
      info: (o: object, m: string) => logs.push(`${m} ${dump(o)}`),
      error: (o: object, m: string) => logs.push(`${m} ${dump(o)}`),
    };
    const client = createPluggyClient({
      clientId: PLUGGY.clientId,
      clientSecret: PLUGGY.clientSecret,
      fetch: fakeFetch,
      sleep: async () => {},
    });
    const timers = manualTimers();
    const sync = await start(client, timers.timers, { log });

    // Pelo botão (web) e pelo agendador (system), para cobrir os dois caminhos de log.
    const err = await api.call(endpoints.syncRun, { body: {} }).catch((e) => e);
    expect(err).toMatchObject({ status: 502, code: SyncErrorCode.PLUGGY_AUTH_FAILED });
    await sync.startScheduler();
    timers.fire(0);
    await waitFor(() => logs.some((l) => l.includes('não concluída')));

    expect(authBodies.join()).toContain(PLUGGY.clientSecret); // o fetch falso foi mesmo usado
    const status = await api.call(endpoints.syncStatus, {});
    expect(status.lastRun).toMatchObject({ status: 'error', errorCode: 'PLUGGY_AUTH_FAILED' });

    const tables = await Promise.all(
      ['settings', 'operations', 'audit_log', 'import_batches'].map(async (name) =>
        dump(await db.db.execute(sql.raw(`select * from ${name}`))),
      ),
    );
    const everything = [dump(err), String(err.message), dump(status), ...logs, ...tables].join(
      '\n',
    );
    expect(everything).toContain('PLUGGY_AUTH_FAILED');
    expect(everything).not.toContain(PLUGGY.clientSecret);
  });
});

/** Timers manuais: guardam os agendamentos; `fire(i)` dispara o i-ésimo. */
function manualTimers() {
  const queue: Array<{ fn: () => void; ms: number }> = [];
  return {
    queue,
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        queue.push({ fn, ms });
        return queue.length;
      },
      clearTimeout: () => {},
    } satisfies SyncTimers,
    fire(i: number) {
      queue[i]?.fn();
    },
  };
}

async function waitFor(cond: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  const until = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > until) throw new Error('waitFor: tempo esgotado');
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe('fechamento: agendador com relógio injetado', () => {
  const HOUR = 60 * 60 * 1000;
  // 07:00 de São Paulo em 01/10/2026 = 10:00Z.
  const SLOT_07 = Date.parse('2026-10-01T10:00:00.000Z');

  it.each([
    // [caso, última ok (ISO), boot (ISO), atraso esperado, gatilho]
    [
      'última ok há 1 h → espera o horário das 07:00',
      '2026-10-01T08:00:00Z',
      '2026-10-01T09:00:00Z',
      HOUR,
      'schedule',
    ],
    [
      'última ok há 9 h → boot + 2 min',
      '2026-10-01T00:00:00Z',
      '2026-10-01T09:00:00Z',
      2 * 60 * 1000,
      'boot',
    ],
    [
      'há 9 h, mas o horário fixo vem antes de boot + 2 min',
      '2026-10-01T00:59:00Z',
      '2026-10-01T09:59:00Z',
      60 * 1000,
      'schedule',
    ],
  ] as const)('%s', async (_caso, lastOk, boot, delay, trigger) => {
    let now = new Date(lastOk);
    const clock = () => now;
    const client = fakeClient(data);
    await start(client, undefined, { clock });
    await api.call(endpoints.syncRun, { body: {} }); // grava a última execução ok em `lastOk`

    now = new Date(boot);
    const timers = manualTimers();
    const sched = createSyncRuntime({
      db: db.db,
      pluggy: PLUGGY,
      clock,
      client,
      timers: timers.timers,
    });
    await sched.startScheduler();
    expect(timers.queue).toHaveLength(1);
    expect(timers.queue[0]?.ms).toBe(delay);
    expect((await sched.status()).nextRunAt).toBe(new Date(now.getTime() + delay).toISOString());

    // Dispara: executa como system/pluggy-sync e reagenda para o horário fixo seguinte.
    now = new Date(now.getTime() + delay);
    timers.fire(0);
    await waitFor(() => timers.queue.length === 2);
    const st = await sched.status();
    expect(st.lastRun).toMatchObject({ status: 'ok', trigger });
    const next = now.getTime() < SLOT_07 ? SLOT_07 : SLOT_07 + 6 * HOUR; // 07:00 ou 13:00 SP
    expect(timers.queue[1]?.ms).toBe(next - now.getTime());
    const ops = await db.db.execute(
      sql`select channel, actor from operations where action = 'sync.status' order by created_at`,
    );
    const rows = (ops as unknown as { rows: Array<{ channel: string; actor: string }> }).rows;
    expect(rows.at(0)).toMatchObject({ channel: 'web' });
    expect(rows.at(-1)).toMatchObject({ channel: 'system', actor: 'pluggy-sync' });
    sched.stop();
  });

  it('sync desligada: startScheduler não agenda nada', async () => {
    const timers = manualTimers();
    const sched = createSyncRuntime({
      db: db.db,
      pluggy: null,
      clock: () => FIXED_NOW,
      timers: timers.timers,
    });
    await sched.startScheduler();
    expect(timers.queue).toHaveLength(0);
  });
});

describe('fechamento: Caixinha em /api/savings-goals', () => {
  it('snapshot pluggy (só Nu Financeira) aparece no progresso da meta', async () => {
    data.investments = [
      { id: 'inv-1', balance: 250.5, status: 'ACTIVE', issuer: 'Nu Financeira S.A.' },
      { id: 'inv-2', balance: 900, status: 'ACTIVE', issuer: 'Banco Exemplo S.A.' },
    ];
    await start(fakeClient(data));
    await api.call(endpoints.savingsGoalsSet, {
      body: { name: 'Colchão fictício', targetCents: 1_000_000 },
    });
    await api.call(endpoints.syncRun, { body: {} });
    const goals = await api.call(endpoints.savingsGoalsList, {});
    expect(goals.items[0]?.progress.snapshot).toMatchObject({ cents: 25050, source: 'pluggy' });
    expect(goals.items[0]?.progress.balanceCents).toBe(25050);
  });
});

describe('fechamento: MCP → API real → sync (fake Pluggy)', () => {
  it('sync_now grava com canal mcp e get_sync_status reflete a execução', async () => {
    await start(fakeClient(data));
    if (!t) throw new Error('app não iniciado');
    const server = createYufinMcp({
      version: '0.0.0-test',
      api: createInternalApiClient(t.app, { channel: 'mcp', actor: 'claude-code#teste' }),
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'yufin-test', version: '0.0.0' });
    await server.connect(serverSide);
    await client.connect(clientSide);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((x) => x.name)).toEqual(
        expect.arrayContaining(['sync_now', 'get_sync_status']),
      );

      const run = await client.callTool({ name: 'sync_now', arguments: {} });
      expect(run.isError, JSON.stringify(run.structuredContent)).toBeFalsy();
      const out = run.structuredContent as { counts: { inserted: number }; operationId: string };
      expect(out.counts.inserted).toBe(4);

      const st = await client.callTool({ name: 'get_sync_status', arguments: {} });
      expect(st.structuredContent).toMatchObject({
        health: 'ok',
        lastRun: { trigger: 'manual', operationId: out.operationId },
      });
      const ops = await db.db.execute(
        sql`select channel from operations where id = ${out.operationId}`,
      );
      expect((ops as unknown as { rows: unknown[] }).rows).toEqual([{ channel: 'mcp' }]);
    } finally {
      await client.close();
    }
  });
});

describe('ajuste: consentExpiresAt do Pluggy normalizado', () => {
  it('normalizeInstant: fuso respeitado, sem fuso = São Paulo, só data = 00:00 SP, lixo = null', () => {
    const cases: Array<[unknown, string | null]> = [
      ['2027-03-31T12:00:00Z', '2027-03-31T12:00:00.000Z'],
      ['2027-03-31T12:00:00.123456+00:00', '2027-03-31T12:00:00.123Z'],
      ['2027-03-31T12:00:00-0300', '2027-03-31T15:00:00.000Z'],
      ['2027-03-31T12:00-03', '2027-03-31T15:00:00.000Z'],
      ['2027-03-31T12:00:00', '2027-03-31T15:00:00.000Z'],
      ['2027-03-31 12:00:00', '2027-03-31T15:00:00.000Z'],
      ['2027-03-31', '2027-03-31T03:00:00.000Z'],
      ['  2027-03-31  ', '2027-03-31T03:00:00.000Z'],
      ['2027-02-30', null],
      ['2027-03-31T24:00:00Z', null],
      ['2027-03-31T12:00:00+25:00', null],
      ['0050-01-01', null],
      ['31/03/2027', null],
      ['amanhã', null],
      ['', null],
      [null, null],
      [undefined, null],
      [1_806_000_000_000, null],
      ['x'.repeat(100), null],
    ];
    for (const [input, expected] of cases)
      expect(normalizeInstant(input), String(input)).toBe(expected);
  });

  it('sync grava ISO com fuso: só data, sem fuso e inválido não derrubam o status', async () => {
    await start(fakeClient(data));
    const runWith = async (consentExpiresAt: string) => {
      data.item = { id: PLUGGY.itemId, status: 'UPDATED', consentExpiresAt };
      await api.call(endpoints.syncRun, { body: {} });
      return api.call(endpoints.syncStatus, {});
    };
    expect((await runWith('2027-03-31')).consentExpiresAt).toBe('2027-03-31T03:00:00.000Z');
    expect((await runWith('2027-03-31T12:00:00')).consentExpiresAt).toBe(
      '2027-03-31T15:00:00.000Z',
    );
    // Inválido: grava null (o anterior não fica valendo como se fosse atual).
    const bad = await runWith('validade indefinida');
    expect(bad.consentExpiresAt).toBeNull();
    expect(bad.lastRun).toMatchObject({ status: 'ok' });
  });

  it('consentimento vencido só com data → PLUGGY_CONSENT_REQUIRED e status 200 com ISO', async () => {
    data.item = { id: PLUGGY.itemId, status: 'UPDATED', consentExpiresAt: '2026-09-01' };
    await start(fakeClient(data));
    const err = await api.call(endpoints.syncRun, { body: {} }).catch((e) => e);
    expect(err).toMatchObject({ code: SyncErrorCode.PLUGGY_CONSENT_REQUIRED });
    const status = await api.call(endpoints.syncStatus, {});
    expect(status).toMatchObject({
      consentExpiresAt: '2026-09-01T03:00:00.000Z',
      lastRun: { status: 'error', errorCode: 'PLUGGY_CONSENT_REQUIRED' },
    });
  });

  it('estado antigo gravado com instantes fora do formato: leitura tolerante (sem 500)', async () => {
    await start(fakeClient(data));
    await recordSyncState(db.db, { channel: 'system', actor: 'teste' }, {
      lastRun: null,
      lastSuccessAt: 'ontem',
      lastSuccessDate: null,
      consentExpiresAt: '2027-03-31T12:00:00',
      itemStatus: 'UPDATED',
      accountMap: [],
    } as StoredSyncState);
    const status = await api.call(endpoints.syncStatus, {});
    expect(status).toMatchObject({
      lastSuccessAt: null,
      consentExpiresAt: '2027-03-31T15:00:00.000Z',
      itemStatus: 'UPDATED',
    });
  });
});

describe('ajuste: snapshot de saldo de origens diferentes no mesmo dia', () => {
  // FIXED_NOW = 2026-09-30 em São Paulo: a sync grava o snapshot `pluggy` nesse dia.
  const caixinha = async () => {
    const accounts = await api.call(endpoints.accountsList, {});
    const savings = accounts.items.find((a) => a.kind === 'savings');
    if (!savings) throw new Error('Caixinha ausente');
    return savings;
  };
  const goalProgress = async () =>
    (await api.call(endpoints.savingsGoalsList, {})).items[0]?.progress;

  it('mesmo as_of: pluggy vence manual, seja o manual gravado antes ou depois da sync', async () => {
    data.investments = [
      { id: 'inv-1', balance: 300, status: 'ACTIVE', issuer: 'Nu Financeira S.A.' },
    ];
    await start(fakeClient(data));
    await api.call(endpoints.savingsGoalsSet, {
      body: { name: 'Colchão fictício', targetCents: 1_000_000 },
    });
    const { id } = await caixinha();

    // manual antes da sync
    await api.call(endpoints.accountsSetBalance, {
      params: { id },
      body: { asOf: '2026-09-30', cents: 11_111 },
    });
    expect((await caixinha()).balance?.anchor).toMatchObject({ cents: 11_111, source: 'manual' });
    await api.call(endpoints.syncRun, { body: {} });
    expect((await caixinha()).balance?.anchor).toMatchObject({ cents: 30_000, source: 'pluggy' });
    expect((await goalProgress())?.snapshot).toMatchObject({
      date: '2026-09-30',
      cents: 30_000,
      source: 'pluggy',
    });

    // manual depois da sync (mesmo dia): continua valendo o pluggy, nas duas leituras
    const set = await api.call(endpoints.accountsSetBalance, {
      params: { id },
      body: { asOf: '2026-09-30', cents: 22_222 },
    });
    expect(set.replaced).toBe(true);
    expect(set.account.balance?.anchor).toMatchObject({ cents: 30_000, source: 'pluggy' });
    expect((await caixinha()).balance?.anchor).toMatchObject({ cents: 30_000, source: 'pluggy' });
    expect((await goalProgress())?.balanceCents).toBe(30_000);
  });

  it('datas diferentes: o snapshot mais recente vence, qualquer que seja a origem', async () => {
    data.investments = [
      { id: 'inv-1', balance: 300, status: 'ACTIVE', issuer: 'Nu Financeira S.A.' },
    ];
    // Sync rodando "ontem" (29/09 em São Paulo): snapshot pluggy de 29/09.
    await start(fakeClient(data), undefined, { clock: () => new Date('2026-09-29T15:00:00Z') });
    await api.call(endpoints.savingsGoalsSet, {
      body: { name: 'Colchão fictício', targetCents: 1_000_000 },
    });
    await api.call(endpoints.syncRun, { body: {} });
    const { id } = await caixinha();
    expect((await caixinha()).balance?.anchor).toMatchObject({
      date: '2026-09-29',
      source: 'pluggy',
    });

    await api.call(endpoints.accountsSetBalance, {
      params: { id },
      body: { asOf: '2026-09-30', cents: 44_444 },
    });
    expect((await caixinha()).balance?.anchor).toMatchObject({
      date: '2026-09-30',
      cents: 44_444,
      source: 'manual',
    });
    expect((await goalProgress())?.snapshot).toMatchObject({ cents: 44_444, source: 'manual' });

    // manual mais antigo que o pluggy não ganha
    await api.call(endpoints.accountsSetBalance, {
      params: { id },
      body: { asOf: '2026-09-28', cents: 55_555 },
    });
    expect((await caixinha()).balance?.anchor).toMatchObject({ cents: 44_444, source: 'manual' });
  });
});
