import { expect, type Page, test } from '@playwright/test';
import {
  credentials,
  expectNoHorizontalOverflow,
  expectOnlyExpectedErrors,
  trackErrors,
} from './support.ts';

// Shell sem sessão (Etapa 02): o guard leva ao /login sem flash da Visão geral; manifest do PWA;
// 404. O fluxo autenticado (login → Visão geral → sair) está em auth.e2e.ts; a navegação da
// Etapa 03 (sidebar ≥ 1024 px, barra inferior abaixo) também fica aqui.

test('sem sessão, / vai para /login?redirect=/ sem mostrar a home; manifest ok; sem erro de console/CSP', async ({
  page,
  request,
}) => {
  const errors = await trackErrors(page);
  await page.goto('/');

  await expect(page).toHaveURL(/\/login\?redirect=%2F$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Visão geral' })).toHaveCount(0);
  await expect(page.getByLabel('Senha', { exact: true })).toBeFocused();
  await expect(page.getByLabel('Senha', { exact: true })).toHaveAttribute(
    'autocomplete',
    'current-password',
  );

  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBeTruthy();
  const manifest = await request.get(href ?? '');
  expect(manifest.status()).toBe(200);
  expect(await manifest.json()).toMatchObject({
    name: 'YuFin',
    display: 'standalone',
    start_url: '/',
  });

  await expectNoHorizontalOverflow(page);
  expectOnlyExpectedErrors(await errors());
});

test('rota profunda cai no fallback da SPA e mostra a página de não encontrado', async ({
  page,
}) => {
  const errors = await trackErrors(page);
  const res = await page.goto('/nao/existe');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Página não encontrada' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Voltar ao início' })).toBeVisible();
  expectOnlyExpectedErrors(await errors());
});

// Etapa 03: navegação principal com banco vazio (a importação é pelo Claude Code, via MCP).
async function signIn(page: Page, path = '/') {
  await page.goto(path);
  await page.getByLabel('Senha', { exact: true }).fill(credentials.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

test.describe('desktop 1280×800', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('sidebar com 5 itens; ?mes passa de Visão geral para Lançamentos; foco no h1; estado vazio', async ({
    page,
  }) => {
    const errors = await trackErrors(page);
    await signIn(page, '/?mes=2026-09');
    await expect(page.getByRole('heading', { level: 1, name: 'Visão geral' })).toBeVisible();

    const nav = page.getByRole('navigation', { name: 'Principal' });
    await expect(nav).toHaveCount(1); // a barra inferior fica oculta (display: none)
    await expect(nav.getByRole('link')).toHaveText([
      'Visão geral',
      'Lançamentos',
      'Faturas',
      'Plano',
      'Entidades',
    ]);
    await expect(nav.getByRole('link', { name: 'Visão geral' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('button', { name: 'Menu da conta' })).toBeVisible();

    await nav.getByRole('link', { name: 'Lançamentos' }).click();
    await expect(page).toHaveURL(/\/lancamentos\?mes=2026-09$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Lançamentos' })).toBeFocused();
    await expect(nav.getByRole('link', { name: 'Lançamentos' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.getByRole('heading', { name: 'Nada importado ainda' })).toBeVisible();

    await nav.getByRole('link', { name: 'Faturas' }).click();
    await expect(page).toHaveURL(/\/faturas$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Faturas' })).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Nada importado ainda' })).toBeVisible();

    await nav.getByRole('link', { name: 'Entidades' }).click();
    await expect(page).toHaveURL(/\/entidades$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Entidades' })).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Nada importado ainda' })).toBeVisible();

    // `mes` inválido é ignorado, sem erro.
    await page.goto('/lancamentos?mes=2026-13&tipo=xyz');
    await expect(page.getByRole('heading', { level: 1, name: 'Lançamentos' })).toBeVisible();

    await expectNoHorizontalOverflow(page);
    expectOnlyExpectedErrors(await errors());
  });
});

test('celular 390×844: header + barra inferior com 4 abas; Faturas ativa em sub-rota', async ({
  page,
}) => {
  const errors = await trackErrors(page);
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Visão geral' })).toBeVisible();

  const nav = page.getByRole('navigation', { name: 'Principal' });
  await expect(nav).toHaveCount(1); // a sidebar fica oculta
  // Entidades saiu da barra (Etapa 04) e foi para o menu do header ("Menu", abaixo de 1024 px).
  await expect(nav.getByRole('link')).toHaveText([
    'Visão geral',
    'Lançamentos',
    'Faturas',
    'Plano',
  ]);
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  await nav.getByRole('link', { name: 'Faturas' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Faturas' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Faturas' })).toHaveAttribute('aria-current', 'page');

  await expectNoHorizontalOverflow(page);
  expectOnlyExpectedErrors(await errors());
});
