import { expect, type Page, test } from '@playwright/test';
import {
  dataURL,
  expectNoHorizontalOverflow,
  expectOnlyExpectedErrors,
  loginAndImport,
  trackErrors,
} from './support.ts';

// Fumaça das Etapas 04 e 06: tela /plano e card "Quanto ainda posso gastar" da Visão geral (no mês
// fechado, "Como fecharam os limites"), com dados sintéticos no
// servidor de dados (`E2E_DATA_PORT`). O mês olhado é fevereiro/2026 (fixtures), já fechado: o
// resultado não depende do relógio real do servidor. A meta é de **entidade** (Padaria Exemplo,
// R$ 1,00), que não depende de categoria nem colide com o que `categorize.e2e.ts` mexe.
// Todas as chamadas de preparo são idempotentes (rodam nos dois viewports, em paralelo).

test.use({ baseURL: dataURL });

const PLAN_TITLE = 'Plano fictício do e2e';
const GOAL_NAME = 'Colchão fictício';

async function seedPlan(page: Page): Promise<void> {
  await loginAndImport(page);
  const headers = { origin: dataURL };
  const ok = async (res: Awaited<ReturnType<Page['request']['get']>>) => {
    expect(res.status(), await res.text()).toBe(200);
    return res.json();
  };

  await ok(
    await page.request.put(`${dataURL}/api/plan`, {
      headers,
      data: {
        title: PLAN_TITLE,
        summary: 'Resumo fictício.',
        startedOn: '2026-01-01',
        rules: ['Regra fictícia'],
        phases: [
          { title: 'Estancar', status: 'current' },
          { title: 'Guardar', status: 'next' },
        ],
        notes: null,
      },
    }),
  );

  const merchants = (await ok(
    await page.request.get(`${dataURL}/api/merchants?q=${encodeURIComponent('Padaria Exemplo')}`),
  )) as { items: Array<{ id: string }> };
  expect(merchants.items).toHaveLength(1);
  await ok(
    await page.request.post(`${dataURL}/api/budgets`, {
      headers,
      data: {
        target: { type: 'merchant', merchantId: merchants.items[0]?.id },
        amountCents: 100,
        fromMonth: '2026-02',
      },
    }),
  );

  const accounts = (await ok(await page.request.get(`${dataURL}/api/accounts`))) as {
    items: Array<{ id: string; kind: string }>;
  };
  const savings = accounts.items.find((a) => a.kind === 'savings');
  expect(savings).toBeDefined();
  await ok(
    await page.request.put(`${dataURL}/api/savings-goals`, {
      headers,
      data: {
        name: GOAL_NAME,
        targetCents: 1_000_000,
        milestones: [{ cents: 100_000, label: 'Primeiro marco' }],
      },
    }),
  );
  await ok(
    await page.request.post(`${dataURL}/api/accounts/${savings?.id}/balance`, {
      headers,
      data: { cents: 150_000 },
    }),
  );
}

async function planShowsData(page: Page): Promise<void> {
  await page.goto('/plano?mes=2026-02');
  await expect(page.getByRole('heading', { level: 1, name: 'Plano' })).toBeVisible();
  await expect(page.getByText(PLAN_TITLE)).toBeVisible();
  const budgets = page.locator('section[aria-labelledby="metas-titulo"]');
  await expect(budgets.getByRole('heading', { name: 'Metas do mês' })).toBeVisible();
  await expect(budgets.getByText('Padaria Exemplo').first()).toBeVisible();
  // Etapa 06: destaque do disponível (a meta de R$ 1,00 estourou) e a lista "Sem limite".
  await expect(budgets.getByText('passou do teto').first()).toBeVisible();
  await expect(budgets.getByRole('heading', { name: 'Sem limite' })).toBeVisible();
  await expect(page.getByRole('heading', { name: GOAL_NAME })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Histórico' })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Card da home no mês fechado: todos os limites aparecem (aqui, a meta estourada) e o card leva
  // ao plano no mesmo mês. Só há limite de entidade: sem o total "Sobrou nos limites".
  await page.goto('/?mes=2026-02');
  const card = page.locator('section[aria-labelledby="limites-titulo"]');
  await expect(card.getByRole('heading', { name: 'Como fecharam os limites' })).toBeVisible();
  await expect(card.getByText('Padaria Exemplo').first()).toBeVisible();
  await expect(card.getByText('passou do teto').first()).toBeVisible();
  await expect(card.getByText('Sobrou nos limites')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await card.getByRole('link', { name: /Ver plano/ }).click();
  await expect(page).toHaveURL(/\/plano\?mes=2026-02$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Plano' })).toBeVisible();
}

test('celular 390×844: /plano e card de limites da Visão geral, sem erro de console/CSP', async ({
  page,
}) => {
  const errors = await trackErrors(page);
  await seedPlan(page);
  await planShowsData(page);
  expectOnlyExpectedErrors(await errors());
});

test.describe('desktop 1280×800', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('/plano e card de limites da Visão geral, sem erro de console/CSP', async ({ page }) => {
    const errors = await trackErrors(page);
    await seedPlan(page);
    await planShowsData(page);
    expectOnlyExpectedErrors(await errors());
  });
});
