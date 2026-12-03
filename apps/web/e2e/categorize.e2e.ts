import { expect, type Page, test } from '@playwright/test';
import {
  dataURL,
  expectNoHorizontalOverflow,
  expectOnlyExpectedErrors,
  loginAndImport,
  trackErrors,
} from './support.ts';

// Fechamento do Marco B: o roteiro do Yuri na web, contra a API real (CSP real) no servidor de
// dados (`E2E_DATA_PORT`), com as fixtures sintéticas importadas pela API:
// Lançamentos → trocar a categoria no chip → Desfazer → Entidades: editar o apelido → o apelido
// aparece em Lançamentos → Visão geral com os gráficos. Sem erro de console nem de CSP.
// Cada viewport mexe numa entidade diferente (as specs rodam em paralelo no mesmo banco; ledger.e2e
// confere outras linhas).

test.use({ baseURL: dataURL });

interface Scenario {
  /** Descrição original do extrato (fica no `title` do texto principal). */
  description: string;
  /** Apelido padrão (nome limpo) da entidade. */
  merchant: string;
  /** Categoria escolhida no popover (busca + clique). */
  category: string;
  nickname: string;
  /** Rótulo do botão que abre a edição do apelido em /entidades. */
  editLabel: (name: string) => string;
}

/** Linha (tabela no desktop, card no celular) do lançamento com esta descrição original. */
function row(page: Page, description: string) {
  return page
    .locator('tr, li')
    .filter({ has: page.locator(`[title="${description}"]`) })
    .filter({ has: page.locator('[data-category-chip]') });
}

async function merchantCategory(page: Page, name: string): Promise<string | null> {
  const res = await page.request.get(`/api/merchants?q=${encodeURIComponent(name)}`);
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { items: Array<{ category: { name: string } | null }> };
  expect(body.items).toHaveLength(1);
  return body.items[0]?.category?.name ?? null;
}

async function organizeFlow(page: Page, s: Scenario): Promise<void> {
  const errors = await trackErrors(page);
  await loginAndImport(page);

  // 1. Lançamentos: o chip abre o popover; escolher a categoria (com "Lembrar", padrão).
  await page.goto('/lancamentos?mes=2026-02');
  await expect(page.getByRole('heading', { level: 1, name: 'Lançamentos' })).toBeVisible();
  const line = row(page, s.description);
  await expect(line).toHaveCount(1);
  await line.getByRole('button', { name: 'Sem categoria. Categorizar' }).click();

  const popover = page.getByRole('dialog', { name: 'Escolher categoria' });
  await expect(popover).toBeVisible();
  await expect(popover.getByRole('checkbox', { name: /Lembrar para os parecidos/ })).toBeChecked();
  await popover.getByRole('searchbox', { name: 'Buscar categoria' }).fill(s.category);
  await popover.getByRole('button', { name: s.category, exact: true }).click();
  await expect(popover).toBeHidden();

  const chosen = line.getByRole('button', { name: `Categoria: ${s.category}. Trocar` });
  await expect(chosen).toBeVisible();
  await expect.poll(() => merchantCategory(page, s.merchant)).toBe(s.category);

  // 2. Toast com Desfazer: volta a "sem categoria" na tela e na API.
  await page.getByRole('status').getByRole('button', { name: 'Desfazer' }).click();
  await expect(line.getByRole('button', { name: 'Sem categoria. Categorizar' })).toBeVisible();
  await expect.poll(() => merchantCategory(page, s.merchant)).toBeNull();
  await expectNoHorizontalOverflow(page);

  // 3. Entidades: editar o apelido (Enter grava).
  await page.goto('/entidades');
  await expect(page.getByRole('heading', { level: 1, name: 'Entidades' })).toBeVisible();
  await page.getByRole('button', { name: s.editLabel(s.merchant) }).click();
  const input = page.getByRole('textbox', { name: `Apelido de ${s.merchant}` });
  await input.fill(s.nickname);
  await input.press('Enter');
  await expect(page.getByText(s.nickname, { exact: true }).first()).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // 4. Lançamentos: o texto principal da linha agora é o apelido.
  await page.goto('/lancamentos?mes=2026-02');
  await expect(row(page, s.description).locator(`[title="${s.description}"]`).first()).toHaveText(
    s.nickname,
  );

  // 5. Visão geral do mês, com os gráficos.
  await page.goto('/?mes=2026-02');
  await expect(page.getByRole('heading', { level: 1, name: 'Visão geral' })).toBeVisible();
  await expect(page.getByText('Gasto por categoria').first()).toBeVisible();
  await expect(page.getByText('Últimos 6 meses').first()).toBeVisible();
  await expect(page.locator('.months-chart svg.recharts-surface')).toBeVisible();
  await expect(page.getByText('Pix no crédito').first()).toBeVisible();
  await expectNoHorizontalOverflow(page);

  expectOnlyExpectedErrors(await errors());
}

test('celular 390×844: chip de categoria → Desfazer → apelido em Entidades → Visão geral', async ({
  page,
}) => {
  await organizeFlow(page, {
    description: 'Ifd*Lanchonete Fulano',
    merchant: 'Ifood Lanchonete Fulano',
    category: 'Delivery',
    nickname: 'Lanchonete do Fulano',
    editLabel: (name) => `Editar apelido de ${name}`,
  });
});

test.describe('desktop 1280×800', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('chip de categoria → Desfazer → apelido em Entidades → Visão geral', async ({ page }) => {
    await organizeFlow(page, {
      description: 'Mp *Loja Fulano 12345',
      merchant: 'Loja Fulano',
      category: 'Eletrônicos',
      nickname: 'Loja de eletrônicos',
      editLabel: (name) => `${name}. Editar apelido`,
    });
  });
});
