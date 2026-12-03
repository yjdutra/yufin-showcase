import { expect, type Page, test } from '@playwright/test';
import {
  type BudgetList,
  BudgetListSchema,
  type BudgetStatus,
  BudgetStatusSchema,
} from '@yufin/contracts';
import {
  dataURL,
  expectNoHorizontalOverflow,
  expectOnlyExpectedErrors,
  loginAndImport,
  trackErrors,
} from './support.ts';

// Fechamento da Etapa 06: "Quanto ainda posso gastar" no **mês corrente** (home e /plano). O
// servidor de e2e usa o relógio real, então o mês corrente não é determinístico com dados reais da
// API: `/api/budgets/status` é simulado com um mês "em andamento" (fev/2026, hoje = dia 12 de 28),
// validado pelo schema do contrato (mock fora do contrato cairia no erro de seção em silêncio). O
// encaixe API real → tela fica com `plan.e2e.ts` (mês fechado). Dados 100% fictícios.
// Service worker bloqueado: o `page.route` não vê requisições que passam por ele.

test.use({ baseURL: dataURL, serviceWorkers: 'block' });

const MONTH = '2026-02';
const uid = (n: number) => `0192f000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const category = (n: number, label: string, parentLabel: string | null = null) => ({
  type: 'category' as const,
  id: uid(n),
  label,
  parentLabel,
  color: null,
  icon: null,
  deleted: false,
});

/** Quatro limites (cabem nos 4 do celular e nos 5 do desktop): estourados no topo, como a API. */
const STATUS: BudgetStatus = BudgetStatusSchema.parse({
  month: MONTH,
  today: '2026-02-12',
  dayOfMonth: 12,
  daysInMonth: 28,
  items: [
    {
      budgetId: uid(101),
      target: { ...category(1, 'Loja Exemplo'), type: 'merchant' },
      limitCents: 10_000,
      spentCents: 12_000,
      committedCents: 0,
      newSpentCents: 12_000,
      expectedCents: 4_286,
      remainingCents: -2_000,
      usedRatio: 1.2,
      daysLeft: 17,
      perDayCents: null,
      status: 'over',
      reason: 'Gastou R$ 120,00 de R$ 100,00 (120%): estourou.',
    },
    {
      budgetId: uid(102),
      target: category(2, 'Lazer'),
      limitCents: 20_000,
      spentCents: 20_000,
      committedCents: 0,
      newSpentCents: 20_000,
      expectedCents: 8_571,
      remainingCents: 0,
      usedRatio: 1,
      daysLeft: 17,
      perDayCents: null,
      status: 'over',
      reason: 'Gastou R$ 200,00 de R$ 200,00 (100%).',
    },
    {
      budgetId: uid(103),
      target: category(3, 'Mercado', 'Alimentação'),
      limitCents: 80_000,
      spentCents: 30_000,
      committedCents: 0,
      newSpentCents: 30_000,
      expectedCents: 34_286,
      remainingCents: 50_000,
      usedRatio: 0.375,
      daysLeft: 17,
      perDayCents: 2_941,
      status: 'ok',
      reason: 'Gastou R$ 300,00 de R$ 800,00 (38%). Restam R$ 500,00.',
    },
    {
      budgetId: uid(104),
      target: category(4, 'Eletrônicos', 'Compras'),
      limitCents: 40_000,
      spentCents: 25_000,
      committedCents: 20_000,
      newSpentCents: 5_000,
      expectedCents: 17_143,
      remainingCents: 15_000,
      usedRatio: 0.625,
      daysLeft: 17,
      perDayCents: 882,
      status: 'ok',
      reason: 'Gastou R$ 250,00 de R$ 400,00 (63%). Restam R$ 150,00.',
    },
  ],
  freeTotalCents: 65_000,
  // 4 categorias + "Sem categoria" = 5 linhas: passa das 3 da home, aparece o link para o plano.
  uncapped: [
    { category: category(11, 'Farmácia', 'Saúde'), cents: 9_000, count: 2 },
    { category: category(12, 'Transporte por app', 'Transporte'), cents: 7_000, count: 3 },
    { category: category(13, 'Assinaturas', 'Casa'), cents: 5_000, count: 1 },
    { category: category(14, 'Presentes', 'Compras'), cents: 3_000, count: 1 },
  ].map(({ category: { type: _t, deleted: _d, ...c }, ...rest }) => ({ category: c, ...rest })),
  uncategorizedCents: 1_000,
  counts: { total: 4, ok: 2, attention: 0, over: 2, achieved: 0, upcoming: 0 },
});

/** As mesmas metas na lista (sem metas nem plano, o /plano mostra só o convite). */
const LIST: BudgetList = BudgetListSchema.parse({
  items: STATUS.items.map((i) => ({
    id: i.budgetId,
    target: i.target,
    amountCents: i.limitCents,
    fromMonth: MONTH,
    toMonth: null,
    notes: null,
    createdAt: '2026-02-01T12:00:00.000Z',
    updatedAt: '2026-02-01T12:00:00.000Z',
  })),
});

async function mockBudgets(page: Page): Promise<void> {
  const json = (body: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
  await page.route('**/api/budgets/status?*', (route) => {
    expect(new URL(route.request().url()).searchParams.get('month')).toBe(MONTH);
    return route.fulfill(json(STATUS));
  });
  await page.route(/\/api\/budgets(\?[^/]*)?$/, (route) => {
    expect(route.request().method()).toBe('GET');
    return route.fulfill(json(LIST));
  });
}

const LABELS = ['Loja Exemplo', 'Lazer', 'Mercado', 'Eletrônicos'];

async function spendable(page: Page, desktop: boolean): Promise<void> {
  await loginAndImport(page);
  await mockBudgets(page);
  await page.goto(`/?mes=${MONTH}`);

  const card = page.locator('section[aria-labelledby="limites-titulo"]');
  await expect(card.getByRole('heading', { name: 'Quanto ainda posso gastar' })).toBeVisible();
  await expect(card.getByText('dia 12 de 28')).toBeVisible();
  // Todos os limites (categoria e entidade, estourados também) e o total livre só das categorias.
  for (const label of LABELS) await expect(card.getByText(label, { exact: true })).toBeVisible();
  await expect(card.getByText('Livre nos limites')).toBeVisible();
  await expect(card.getByText(/R\$\s650,00/).first()).toBeVisible();
  await expect(card.getByText('pode gastar').first()).toBeVisible();
  await expect(card.getByText('passou do teto').first()).toBeVisible();
  await expect(card.getByText(/R\$\s29,41\/dia/)).toBeVisible();
  await expect(card.getByText(/R\$\s8,82\/dia/)).toBeVisible();
  // Parcelas antigas listradas: legenda + segmento listrado (recortado pelo `clipPath`) só na barra
  // de Eletrônicos, a única com parcela antiga.
  await expect(card.getByText('parcelas de compras antigas')).toBeVisible();
  await expect(card.locator('rect[clip-path][fill^="url(#"]')).toHaveCount(1);
  await expect(card.getByText('Ver plano →')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Link para a lista completa "Sem limite" no plano: leva a #sem-limite e foca o h3.
  const toAll = desktop
    ? card.getByRole('link', { name: 'ver todas' })
    : card.getByRole('link', { name: 'Ver todas (5) no plano →' });
  await toAll.click();
  await expect(page).toHaveURL(new RegExp(`/plano\\?mes=${MONTH}#sem-limite$`));
  await expect(page.locator('#sem-limite-titulo')).toBeFocused();

  const budgets = page.locator('section[aria-labelledby="metas-titulo"]');
  for (const label of LABELS) await expect(budgets.getByText(label).first()).toBeVisible();
  await expect(budgets.getByText('pode gastar').first()).toBeVisible();
  await expect(budgets.getByText(/R\$\s29,41\/dia/).first()).toBeVisible();
  await expect(budgets.locator('rect[clip-path][fill^="url(#"]')).toHaveCount(1);
  const all = page.locator('#sem-limite');
  for (const label of [
    'Farmácia',
    'Transporte por app',
    'Assinaturas',
    'Presentes',
    'Sem categoria',
  ]) {
    await expect(all.getByText(label).first()).toBeVisible();
  }
  await expectNoHorizontalOverflow(page);
}

test('celular 390×844: "Quanto ainda posso gastar" no mês corrente → #sem-limite no plano', async ({
  page,
}) => {
  const errors = await trackErrors(page);
  await spendable(page, false);
  expectOnlyExpectedErrors(await errors());
});

test.describe('desktop 1280×800', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('"Quanto ainda posso gastar" no mês corrente → #sem-limite no plano', async ({ page }) => {
    const errors = await trackErrors(page);
    await spendable(page, true);
    expectOnlyExpectedErrors(await errors());
  });
});
