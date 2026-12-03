import {
  type ApiClient,
  type Category,
  endpoints,
  type Merchant,
  type Transaction,
} from '@yufin/contracts';
import { isNull } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../src/db/client.ts';
import { transactions } from '../src/db/schema/index.ts';
import { withOperation } from '../src/db/with-operation.ts';
import { createInternalApiClient } from '../src/http/internal-caller.ts';
import { backfillCategorization } from '../src/services/backfill.ts';
import { categoryDomain } from '../src/services/category-domain.ts';
import {
  apiError,
  DUE_FECHADA,
  DUE_FUTURA,
  importFixture,
  listAll,
  only,
} from './helpers/ledger.ts';
import { createTestApp, createTestDbFactory, type TestApp } from './helpers/test-app.ts';

// Fechamento do Marco B (Etapa 03): entidades, categorias, regras e relatórios pela API, sobre
// PGlite. O modelo do banco já nasce com `conta.csv` + `fatura-fechada.csv` (fixtures sintéticas)
// importados, e cada teste recebe um clone (~0,4 s). A matriz de `matchRule`, `monthlySummary`,
// `pixCreditCost` e `describeMerchant` fica no domínio; aqui só o encaixe ponta a ponta e as
// garantias do ADR 0015 (precedência, undo, recategorizar em todo caminho de escrita).

const WEB = { channel: 'web', actor: 'yuri' } as const;

let factory: Awaited<ReturnType<typeof createTestDbFactory>>;
let db: DbHandle;
let t: TestApp;
let api: ApiClient;
/** Contagens das importações do modelo (gravadas uma vez, no seed). */
let seedCounts: { conta: unknown; fatura: unknown };

beforeAll(async () => {
  factory = await createTestDbFactory({
    async seed(handle) {
      const seedApp = await createTestApp({ db: handle });
      const seedApi = createInternalApiClient(seedApp.app, WEB);
      const conta = await importFixture(seedApi, 'conta.csv');
      const fatura = await importFixture(seedApi, 'fatura-fechada.csv', DUE_FECHADA);
      seedCounts = { conta: conta.counts, fatura: fatura.counts };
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

let categoriesCache: Category[] | undefined;
async function category(key: string): Promise<Category> {
  categoriesCache ??= (await api.call(endpoints.categoriesList, { query: {} })).items;
  const found = categoriesCache.find((c) => c.key === key);
  if (!found) throw new Error(`categoria ${key} não está no seed`);
  return found;
}

async function merchants(query: { uncategorized?: 'true'; includeDeleted?: 'true' } = {}) {
  return (await api.call(endpoints.merchantsList, { query: { limit: 200, ...query } })).items;
}
async function merchant(displayName: string): Promise<Merchant> {
  return only((await merchants()).filter((m) => m.displayName === displayName));
}

const txsOf = (m: Merchant) => listAll(api, { merchantId: m.id });
const byDescription = (items: Transaction[], text: string) =>
  items.filter((tx) => tx.description.includes(text));
const categoryKeyOf = (tx: Transaction) => tx.category?.id ?? null;

const undo = (id: string) =>
  api.call(endpoints.operationsUndo, { params: { id }, body: { dryRun: false } });

/** Estado visível de lançamentos e entidades, sem carimbos que o undo pode mexer. */
async function visibleState() {
  const [txs, ms] = await Promise.all([listAll(api), merchants()]);
  const strip = <T extends { id: string; updatedAt: string }>(rows: T[]) =>
    rows.map(({ updatedAt: _u, ...rest }) => rest).sort((a, b) => a.id.localeCompare(b.id));
  return { transactions: strip(txs), merchants: strip(ms) };
}

// ---------------------------------------------------------------------------------------------

describe('importação liga entidades', () => {
  it('cria as entidades (counts) e junta o Pix da conta e o Pix no crédito do mesmo favorecido', async () => {
    expect(seedCounts.conta).toMatchObject({ inserted: 7, merchantsCreated: 2, categorized: 0 });
    // 10 novas (Fulano de Tal já veio da conta); IOF → encargos e o estorno → Estornos (sistema).
    expect(seedCounts.fatura).toMatchObject({
      inserted: 19,
      merchantsCreated: 10,
      categorized: 2,
    });
    expect(await merchants()).toHaveLength(12);

    const fulano = await merchant('Fulano de Tal');
    expect(fulano).toMatchObject({ kind: 'person', category: null });
    expect(fulano.aliases).toEqual(['PIX:FULANO DE TAL']);
    const lines = (await txsOf(fulano)).map((tx) => tx.lineClass).sort();
    expect(lines).toEqual(['pix_credit', 'pix_received', 'pix_sent']);

    // Entidade nova nasce sem categoria; o apelido padrão é o nome limpo.
    const ifood = await merchant('Ifood Lanchonete Fulano');
    expect(ifood).toMatchObject({ category: null, uncategorizedCount: 1, totalCents: -4590 });
  });
});

describe('entidade: apelido e categoria', () => {
  it('merchants.update recategoriza os não manuais; o manual fica; undo volta ao estado anterior', async () => {
    const cafe = await merchant('Cafe Exemplo');
    const [first] = await txsOf(cafe);
    const restaurantes = await category('alimentacao.restaurantes');
    const padaria = await category('alimentacao.padaria_lanches');

    // Um dos 4 cafés escolhido à mão (sem "lembrar"): manual.
    await api.call(endpoints.transactionsCategorize, {
      body: { items: [{ transactionIds: [first?.id as string], categoryId: restaurantes.id }] },
    });
    const before = await visibleState();

    const res = await api.call(endpoints.merchantsUpdate, {
      params: { id: cafe.id },
      body: { displayName: 'Café da esquina', categoryId: padaria.id },
    });
    expect(res.recategorized).toBe(3);
    expect(res.merchant).toMatchObject({
      displayName: 'Café da esquina',
      category: { id: padaria.id },
    });

    const after = await txsOf(cafe);
    expect(after).toHaveLength(4);
    expect(after.every((tx) => tx.merchant?.displayName === 'Café da esquina')).toBe(true);
    const manual = only(after.filter((tx) => tx.categorySource === 'manual'));
    expect(manual).toMatchObject({ id: first?.id, category: { id: restaurantes.id } });
    const followers = after.filter((tx) => tx.categorySource === 'merchant');
    expect(followers).toHaveLength(3);
    expect(followers.every((tx) => tx.category?.id === padaria.id)).toBe(true);

    await undo(res.operationId);
    expect(await visibleState()).toEqual(before);
  });

  it('remember ("Lembrar para os parecidos") vira a categoria da entidade e propaga', async () => {
    const cafe = await merchant('Cafe Exemplo');
    const [first] = await txsOf(cafe);
    const padaria = await category('alimentacao.padaria_lanches');

    const res = await api.call(endpoints.transactionsCategorize, {
      body: {
        items: [{ transactionIds: [first?.id as string], categoryId: padaria.id }],
        remember: true,
      },
    });
    expect(res).toMatchObject({ changed: 1, propagated: 3, merchantsUpdated: 1, rulesUpserted: 0 });
    expect((await merchant('Cafe Exemplo')).category?.id).toBe(padaria.id);
    const after = await txsOf(cafe);
    expect(after.map((tx) => [tx.categorySource, categoryKeyOf(tx)])).toEqual(
      Array(4).fill(['merchant', padaria.id]),
    );
  });

  it('remember em lançamento sem entidade cria regra equals e categoriza os parecidos', async () => {
    const credito = only(byDescription(await listAll(api), 'Crédito em conta'));
    expect(credito.merchant).toBeNull();
    const cashback = await category('receitas.cashback');
    const res = await api.call(endpoints.transactionsCategorize, {
      body: { items: [{ transactionIds: [credito.id], categoryId: cashback.id }], remember: true },
    });
    expect(res).toMatchObject({ changed: 1, merchantsUpdated: 0, rulesUpserted: 1 });
    const rule = only((await api.call(endpoints.categoryRulesList, { query: {} })).items);
    expect(rule).toMatchObject({ matchType: 'equals', pattern: 'CREDITO EM CONTA' });
    expect(only(byDescription(await listAll(api), 'Crédito em conta'))).toMatchObject({
      categorySource: 'rule',
      categoryRuleId: rule.id,
      category: { id: cashback.id },
    });
  });

  it('merchants.merge move aliases e lançamentos; alvo sem categoria herda a da origem; undo restaura', async () => {
    const target = await merchant('Loja Parcelada Exemplo');
    const source = await merchant('Outra Loja Exemplo');
    const casa = await category('compras.casa');
    await api.call(endpoints.merchantsUpdate, {
      params: { id: source.id },
      body: { categoryId: casa.id },
    });
    const before = await visibleState();

    const body = { targetId: target.id, sourceIds: [source.id] };
    const preview = await api.call(endpoints.merchantsMerge, { body: { ...body, dryRun: true } });
    expect(preview).toMatchObject({ dryRun: true, operationId: null, transactionsMoved: 1 });
    expect(await visibleState()).toEqual(before);

    const res = await api.call(endpoints.merchantsMerge, { body });
    expect(res).toMatchObject({ aliasesMoved: 1, transactionsMoved: 1 });
    expect(res.merchant.aliases.sort()).toEqual(['LOJA PARCELADA EXEMPLO', 'OUTRA LOJA EXEMPLO']);
    expect(res.merchant.category?.id).toBe(casa.id);

    const moved = await txsOf(target);
    expect(moved.map((tx) => tx.description).sort()).toEqual([
      'Loja Parcelada Exemplo - Parcela 3/10',
      'Outra Loja Exemplo - 2/4',
    ]);
    expect(moved.every((tx) => tx.category?.id === casa.id)).toBe(true);
    expect((await merchants()).some((m) => m.id === source.id)).toBe(false);
    const gone = only(
      (await merchants({ includeDeleted: 'true' })).filter((m) => m.id === source.id),
    );
    expect(gone.mergedIntoId).toBe(target.id);

    await undo(res.operationId as string);
    expect(await visibleState()).toEqual(before);
  });

  it('nova importação já chega categorizada (pela entidade e pela regra)', async () => {
    const parcelada = await merchant('Loja Parcelada Exemplo');
    const casa = await category('compras.casa');
    const mercado = await category('alimentacao.mercado');
    await api.call(endpoints.merchantsUpdate, {
      params: { id: parcelada.id },
      body: { categoryId: casa.id },
    });
    const { rule } = await api.call(endpoints.categoryRulesUpsert, {
      body: { categoryId: mercado.id, matchType: 'equals', pattern: 'Mercado Exemplo' },
    });

    const res = await importFixture(api, 'fatura-futura.csv', DUE_FUTURA);
    // Novas: Mercado e Assinatura (Loja Parcelada e Beltrano já existiam).
    expect(res.counts).toMatchObject({ inserted: 4, merchantsCreated: 2, categorized: 2 });
    const fresh = await listAll(api, { invoiceId: res.invoice?.id as string });
    expect(only(byDescription(fresh, 'Parcela 4/10'))).toMatchObject({
      categorySource: 'merchant',
      category: { id: casa.id },
    });
    expect(only(byDescription(fresh, 'Mercado Exemplo'))).toMatchObject({
      categorySource: 'rule',
      categoryRuleId: rule.id,
      category: { id: mercado.id },
    });
    expect(only(byDescription(fresh, 'Assinatura Exemplo')).category).toBeNull();
  });
});

describe('regras', () => {
  it('categoryRules.apply: expectedCount errado → 409 sem gravar; certo grava; entidade com categoria vence a regra', async () => {
    const padaria = await category('alimentacao.padaria_lanches');
    const restaurantes = await category('alimentacao.restaurantes');
    // A entidade da padaria tem categoria: a regra não a sobrescreve.
    await api.call(endpoints.merchantsUpdate, {
      params: { id: (await merchant('Padaria Exemplo')).id },
      body: { categoryId: restaurantes.id },
    });
    const { rule } = await api.call(endpoints.categoryRulesUpsert, {
      body: { categoryId: padaria.id, matchType: 'contains', pattern: 'exemplo' },
    });
    // Upsert do mesmo padrão não duplica.
    const again = await api.call(endpoints.categoryRulesUpsert, {
      body: { categoryId: padaria.id, matchType: 'contains', pattern: 'EXEMPLO' },
    });
    expect({ created: again.created, id: again.rule.id }).toEqual({ created: false, id: rule.id });

    const preview = await api.call(endpoints.categoryRulesApply, { body: { dryRun: true } });
    expect(preview.operationId).toBeNull();
    expect(preview.changed).toBeGreaterThan(0);

    const err = await apiError(
      api.call(endpoints.categoryRulesApply, {
        body: { dryRun: false, expectedCount: preview.changed + 1 },
      }),
    );
    expect({ status: err.status, code: err.code }).toEqual({
      status: 409,
      code: 'EXPECTED_COUNT_MISMATCH',
    });
    expect((await listAll(api)).some((tx) => tx.categorySource === 'rule')).toBe(false);

    const done = await api.call(endpoints.categoryRulesApply, {
      body: { dryRun: false, expectedCount: preview.changed },
    });
    expect(done.changed).toBe(preview.changed);
    const ruled = (await listAll(api)).filter((tx) => tx.categorySource === 'rule');
    expect(ruled).toHaveLength(preview.changed);
    expect(ruled.every((tx) => tx.categoryRuleId === rule.id && tx.kind === 'regular')).toBe(true);
    expect(byDescription(ruled, 'Cafe Exemplo')).toHaveLength(4);
    expect(only(byDescription(await listAll(api), 'Padaria Exemplo'))).toMatchObject({
      categorySource: 'merchant',
      category: { id: restaurantes.id },
    });
  });
});

describe('recusas', () => {
  it('categorizar transferência → 422 CATEGORIZE_INVALID, nada gravado', async () => {
    const pix = only(
      byDescription(await listAll(api, { kind: 'transfer' }), 'Pix no Crédito - Fulano'),
    );
    const before = await visibleState();
    const err = await apiError(
      api.call(endpoints.transactionsCategorize, {
        body: {
          items: [
            { transactionIds: [pix.id], categoryId: (await category('compras.diversos')).id },
          ],
        },
      }),
    );
    expect({ status: err.status, code: err.code }).toEqual({
      status: 422,
      code: 'CATEGORIZE_INVALID',
    });
    expect(await visibleState()).toEqual(before);
  });

  it('categoria de sistema é imutável (409 CATEGORY_SYSTEM); 3º nível → 422 CATEGORY_INVALID', async () => {
    const iof = await category('encargos.iof_internacional');
    const sys = await apiError(
      api.call(endpoints.categoriesUpdate, { params: { id: iof.id }, body: { name: 'Outro' } }),
    );
    expect({ status: sys.status, code: sys.code }).toEqual({
      status: 409,
      code: 'CATEGORY_SYSTEM',
    });

    // 2º nível ok (herda kind e cor do grupo); filha de filha não.
    const alimentacao = await category('alimentacao');
    const { category: marmita2 } = await api.call(endpoints.categoriesCreate, {
      body: { name: 'Marmita da esquina', parentId: alimentacao.id },
    });
    expect(marmita2).toMatchObject({ parentId: alimentacao.id, kind: 'expense' });
    const third = await apiError(
      api.call(endpoints.categoriesCreate, { body: { name: 'Nível 3', parentId: marmita2.id } }),
    );
    expect({ status: third.status, code: third.code }).toEqual({
      status: 422,
      code: 'CATEGORY_INVALID',
    });
  });
});

describe('relatórios', () => {
  it('reports.monthly: Σ grupos + sem categoria = gastos; transferência e Pix no crédito ficam fora', async () => {
    const padaria = await category('alimentacao.padaria_lanches');
    const eletronicos = await category('compras.eletronicos');
    await api.call(endpoints.merchantsBulkUpdate, {
      body: {
        items: [
          { id: (await merchant('Cafe Exemplo')).id, categoryId: padaria.id },
          { id: (await merchant('Loja Fulano')).id, categoryId: eletronicos.id },
        ],
      },
    });

    const m = await api.call(endpoints.reportsMonthly, { query: { month: '2026-02' } });
    const groups = m.expensesByCategory.reduce((s, g) => s + g.cents, 0);
    expect(groups + m.uncategorized.expensesCents).toBe(m.expensesCents);
    const names = m.expensesByCategory.map((g) => g.category.name);
    expect(names).toEqual(expect.arrayContaining(['Alimentação', 'Compras']));
    expect(m.expensesByCategory.find((g) => g.category.name === 'Compras')?.cents).toBe(123_456);

    // Gastos = só `regular` que saem no mês (estorno abate); transfer/debt fora.
    const feb = await listAll(api, { from: '2026-02-01', to: '2026-02-28' });
    const regularOut = feb
      .filter((tx) => tx.kind === 'regular' && (tx.amountCents < 0 || tx.lineClass === 'refund'))
      .reduce((s, tx) => s - tx.amountCents, 0);
    expect(m.expensesCents).toBe(regularOut);
    expect(m.expensesCents).toBe(265_171);
    // Pix no crédito (114.000 + 52.000), pagamento (250.000), limite convertido e parcelamento de
    // fatura existem no mês, mas não entram.
    const outside = feb.filter((tx) => tx.kind !== 'regular');
    expect(outside.map((tx) => tx.lineClass).sort()).toEqual([
      'credit_limit_conversion',
      'invoice_installment',
      'invoice_payment',
      'invoice_payment',
      'pix_credit',
      'pix_credit',
      'pix_credit_deposit',
      'reserve',
    ]);
    expect(m.feesCents).toBe(175);
    // "Crédito em conta" e o Pix recebido sem categoria ficam pendentes, não viram receita.
    expect(m.incomeCents).toBe(0);
    expect(m.uncategorized).toMatchObject({ inflowCount: 2, inflowCents: 651_234 });

    const overview = await api.call(endpoints.reportsOverview, {
      query: { months: 2, until: '2026-02' },
    });
    expect(overview.months.map((o) => [o.month, o.expensesCents])).toEqual([
      ['2026-01', 999],
      ['2026-02', 265_171],
    ]);
  });

  it('reports.pixCreditCost casa o Pix enviado com o "Pix no Crédito" do mesmo favorecido', async () => {
    const r = await api.call(endpoints.reportsPixCreditCost, { query: { month: '2026-02' } });
    expect(r).toMatchObject({
      principalCents: 100_000,
      chargedCents: 114_000,
      costCents: 14_000,
      costRateBps: 1_400,
      count: 1,
    });
    const item = only(r.items);
    expect(item).toMatchObject({
      source: 'pix_credit',
      date: '2026-02-05',
      installmentCount: 1,
      complete: true,
      merchant: { displayName: 'Fulano de Tal' },
    });
    const all = await listAll(api);
    const card = only(byDescription(all, 'Pix no Crédito - Fulano'));
    const sent = only(
      all.filter((tx) => tx.lineClass === 'pix_sent' && tx.amountCents === -100_000),
    );
    expect(item.cardTransactionIds).toEqual([card.id]);
    expect(item.pixTransactionId).toBe(sent.id);
    // Beltrano (1/2, sem Pix na conta) e o limite convertido (sem "Crédito em conta" do valor)
    // ficam como não casados.
    expect(r.unmatched.cardTransactionIds).toHaveLength(2);
  });
});

describe('backfill no boot', () => {
  it('liga e categoriza o que veio antes da 0006; rodar de novo é no-op', async () => {
    const padaria = await category('alimentacao.padaria_lanches');
    await api.call(endpoints.merchantsUpdate, {
      params: { id: (await merchant('Cafe Exemplo')).id },
      body: { categoryId: padaria.id },
    });
    const before = await visibleState();

    // Simula lançamentos de antes da migration 0006: sem entidade e sem categoria.
    await withOperation(
      db.db,
      { channel: 'system', actor: 'teste' },
      { action: 'teste.zera' },
      (tx) =>
        tx
          .update(transactions)
          .set({ merchantId: null, categoryId: null, categorySource: null, categoryRuleId: null })
          .where(isNull(transactions.deletedAt)),
    );
    expect((await listAll(api)).every((tx) => tx.merchant === null && tx.category === null)).toBe(
      true,
    );

    const first = await backfillCategorization(db.db, categoryDomain);
    expect(first).not.toBeNull();
    expect(first).toMatchObject({ merchantsCreated: 0 });
    expect(first?.linked).toBeGreaterThan(0);
    expect(first?.operationId).not.toBeNull();
    const ops = await api.call(endpoints.operationsList, {
      query: { action: 'merchants.backfill' },
    });
    expect(only(ops.items)).toMatchObject({ channel: 'system' });

    // Mesmas entidades e categorias de antes (só os carimbos mudam).
    const after = await visibleState();
    expect(after.transactions).toEqual(before.transactions);

    expect(await backfillCategorization(db.db, categoryDomain)).toBeNull();
  });
});

describe('ADR 0015: todo caminho de escrita recategoriza', () => {
  it('merchants.bulkUpdate (com dryRun) e categoryId null devolvem os lançamentos ao "sem categoria"', async () => {
    const cafe = await merchant('Cafe Exemplo');
    const padaria = await category('alimentacao.padaria_lanches');
    const body = { items: [{ id: cafe.id, categoryId: padaria.id }] };
    const preview = await api.call(endpoints.merchantsBulkUpdate, {
      body: { ...body, dryRun: true },
    });
    expect(preview).toMatchObject({ dryRun: true, recategorized: 4, operationId: null });
    expect((await txsOf(cafe)).every((tx) => tx.category === null)).toBe(true);

    const res = await api.call(endpoints.merchantsBulkUpdate, { body });
    expect(res.recategorized).toBe(4);
    expect((await txsOf(cafe)).every((tx) => tx.category?.id === padaria.id)).toBe(true);

    await api.call(endpoints.merchantsUpdate, {
      params: { id: cafe.id },
      body: { categoryId: null },
    });
    expect((await txsOf(cafe)).every((tx) => tx.category === null)).toBe(true);
  });

  it('transactions.update (kind) tira e devolve a categoria da entidade', async () => {
    const cafe = await merchant('Cafe Exemplo');
    const padaria = await category('alimentacao.padaria_lanches');
    await api.call(endpoints.merchantsUpdate, {
      params: { id: cafe.id },
      body: { categoryId: padaria.id },
    });
    const [tx] = await txsOf(cafe);
    const id = tx?.id as string;

    const debt = await api.call(endpoints.transactionsUpdate, {
      params: { id },
      body: { kind: 'debt_movement' },
    });
    expect(debt.transaction.kind).toBe('debt_movement');
    expect(debt.transaction.category?.id).not.toBe(padaria.id);
    expect(debt.transaction.categorySource ?? 'system').toBe('system');

    const back = await api.call(endpoints.transactionsUpdate, {
      params: { id },
      body: { kind: 'regular' },
    });
    expect(back.transaction).toMatchObject({
      kind: 'regular',
      categorySource: 'merchant',
      category: { id: padaria.id },
    });
  });

  it('transfers.link/unlink recalculam a categoria das pernas', async () => {
    // Pix enviado (conta) de uma entidade com categoria, pareado à mão com uma linha do cartão: vira
    // transferência e perde a categoria da entidade; desfeito o par, volta a segui-la.
    const empresa = await merchant('Empresa Exemplo Ltda');
    const servicos = await category('pessoas.servicos');
    await api.call(endpoints.merchantsUpdate, {
      params: { id: empresa.id },
      body: { categoryId: servicos.id },
    });
    const all = await listAll(api);
    const sent = only(await txsOf(empresa));
    expect(sent).toMatchObject({ kind: 'regular', categorySource: 'merchant' });
    const estorno = only(all.filter((tx) => tx.lineClass === 'refund'));

    const linked = await api.call(endpoints.transfersLink, {
      body: { legIds: [sent.id, estorno.id] },
    });
    const leg = only(linked.legs.filter((l) => l.id === sent.id));
    expect(leg.kind).toBe('transfer');
    expect(leg.category?.id).not.toBe(servicos.id);
    expect(leg.categorySource).not.toBe('merchant');

    const unlinked = await api.call(endpoints.transfersUnlink, {
      params: { id: linked.transferId },
    });
    expect(only(unlinked.legs.filter((l) => l.id === sent.id))).toMatchObject({
      kind: 'regular',
      categorySource: 'merchant',
      category: { id: servicos.id },
    });
  });

  it('categories.delete: com reassignTo os lançamentos e a entidade mudam; sem, ficam sem categoria', async () => {
    const alimentacao = await category('alimentacao');
    const mercado = await category('alimentacao.mercado');
    const { category: nova } = await api.call(endpoints.categoriesCreate, {
      body: { name: 'Café', parentId: alimentacao.id },
    });
    const { category: outra } = await api.call(endpoints.categoriesCreate, {
      body: { name: 'Lanchinho', parentId: alimentacao.id },
    });
    const cafe = await merchant('Cafe Exemplo');
    const ifood = await merchant('Ifood Lanchonete Fulano');
    await api.call(endpoints.merchantsBulkUpdate, {
      body: {
        items: [
          { id: cafe.id, categoryId: nova.id },
          { id: ifood.id, categoryId: outra.id },
        ],
      },
    });

    const moved = await api.call(endpoints.categoriesDelete, {
      params: { id: nova.id },
      query: { reassignTo: mercado.id },
    });
    expect(moved).toMatchObject({ transactionsAffected: 4, merchantsAffected: 1 });
    expect((await merchant('Cafe Exemplo')).category?.id).toBe(mercado.id);
    expect((await txsOf(cafe)).every((tx) => tx.category?.id === mercado.id)).toBe(true);

    const dropped = await api.call(endpoints.categoriesDelete, {
      params: { id: outra.id },
      query: {},
    });
    expect(dropped).toMatchObject({ transactionsAffected: 1, merchantsAffected: 1 });
    expect((await merchant('Ifood Lanchonete Fulano')).category).toBeNull();
    expect(only(await txsOf(ifood)).category).toBeNull();
  });
});
