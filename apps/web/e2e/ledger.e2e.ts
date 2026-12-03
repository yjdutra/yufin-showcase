import { expect, type Page, test } from '@playwright/test';
import {
  dataURL,
  expectNoHorizontalOverflow,
  expectOnlyExpectedErrors,
  loginAndImport,
  trackErrors,
} from './support.ts';

// Fumaça das telas do Marco A com dados: importa as fixtures **sintéticas** do domínio pela API
// (servidor próprio, `E2E_DATA_PORT`, para não sujar o banco vazio das outras specs) e confere que
// Lançamentos, Faturas e Visão geral carregam e mostram o dado, sem erro de console nem de CSP.
// Desde o Marco B o texto principal da linha é o apelido da entidade (a descrição original fica
// como detalhe). `categorize.e2e.ts` mexe em outras entidades (Loja Fulano, Ifood…), não nesta.

test.use({ baseURL: dataURL });

async function screensShowData(page: Page): Promise<void> {
  await page.goto('/lancamentos?mes=2026-02');
  await expect(page.getByRole('heading', { level: 1, name: 'Lançamentos' })).toBeVisible();
  await expect(page.getByText('Padaria Exemplo').first()).toBeVisible();
  // O texto principal é o apelido (padrão: o nome limpo); a descrição original fica no `title`.
  await expect(
    page
      .locator('[title="99food *Restaurante Exemplo"]')
      .filter({ hasText: /^99food Restaurante Exemplo$/ })
      .first(),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.goto('/faturas');
  await expect(page).toHaveURL(/\/faturas\/[0-9a-f-]{36}/);
  await expect(page.getByText(/4\.571,70/).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await page.goto('/?mes=2026-02');
  await expect(page.getByRole('heading', { level: 1, name: 'Visão geral' })).toBeVisible();
  await expect(page.getByText('Nada importado ainda')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
}

test('celular 390×844: Lançamentos, Fatura e Visão geral com dados importados', async ({
  page,
}) => {
  const errors = await trackErrors(page);
  await loginAndImport(page);
  await screensShowData(page);
  expectOnlyExpectedErrors(await errors());
});

test.describe('desktop 1280×800', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('Lançamentos, Fatura e Visão geral com dados importados', async ({ page }) => {
    const errors = await trackErrors(page);
    await loginAndImport(page);
    await screensShowData(page);
    expectOnlyExpectedErrors(await errors());
  });
});
