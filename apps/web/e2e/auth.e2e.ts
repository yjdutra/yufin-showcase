import { expect, test } from '@playwright/test';
import {
  credentials,
  expectNoHorizontalOverflow,
  expectOnlyExpectedErrors,
  trackErrors,
} from './support.ts';

// Login web ponta a ponta contra a API real (CSP real, PGlite em memória), com a senha gerada no
// playwright.config.ts.

test('login com senha → Visão geral (vazia) → Sair → Voltar não mostra a Visão geral', async ({
  page,
}) => {
  const errors = await trackErrors(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible();

  await page.getByLabel('Senha', { exact: true }).fill(credentials.password);
  await page.getByRole('button', { name: 'Entrar' }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Visão geral' })).toBeVisible();
  // Banco vazio: só a instrução para o Claude Code, sem números zerados.
  await expect(page.getByRole('heading', { name: 'Nada importado ainda' })).toBeVisible();
  await expect(page.getByText('atualiza o YuFin com estes arquivos')).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // Login, guard e logout navegam com `replace`: para "Voltar" cair numa tela protegida, ela precisa
  // estar no histórico. Abre a Visão geral de novo por outra URL (a mesma URL vira recarga e
  // substitui a entrada). Fica: [/ (documento do login), /?mes=2026-09]; o logout substitui a
  // segunda pelo /login.
  await page.goto('/?mes=2026-09');
  await expect(page.getByRole('heading', { level: 1, name: 'Visão geral' })).toBeVisible();

  // Abaixo de 1024 px o botão do header se chama "Menu" (tem Entidades e a conta; Etapa 04).
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await expect(page.getByText(/^Sessão até/)).toBeVisible();
  await page.getByRole('button', { name: 'Sair' }).click();

  await expect(page).toHaveURL(/\/login\?motivo=saiu$/);
  await expect(page.getByText('Você saiu do YuFin.')).toBeVisible();
  expect((await page.request.get('/api/status')).status()).toBe(401);

  await page.goBack();
  await expect(page).toHaveURL(/\/login\?redirect=%2F$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Visão geral' })).toHaveCount(0);
  await expect(page.getByText('Nada importado ainda')).toHaveCount(0);

  expectOnlyExpectedErrors(await errors());
});

test('redirect para outra origem (//evil.example) cai em / depois do login (Enter na senha)', async ({
  page,
}) => {
  const errors = await trackErrors(page);
  await page.goto('/login?redirect=%2F%2Fevil.example');
  await page.getByLabel('Senha', { exact: true }).fill(credentials.password);
  await page.getByLabel('Senha', { exact: true }).press('Enter');

  await expect(page.getByRole('heading', { level: 1, name: 'Visão geral' })).toBeVisible();
  const url = new URL(page.url());
  expect(url.origin).toBe(new URL(test.info().project.use.baseURL ?? '').origin);
  expect(url.pathname).toBe('/');

  // G1-B1: já autenticado, o guard inverso do `/login` aplica o mesmo `safeRedirect`, sem novo
  // login. Variantes que só viram `//` depois de normalizar ou decodificar.
  for (const evil of ['/x/..//evil.example', '/.//evil', '/%2F%2Fevil', '/\\evil']) {
    await page.goto(`/login?redirect=${encodeURIComponent(evil)}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Visão geral' })).toBeVisible();
    const landed = new URL(page.url());
    expect(landed.origin, evil).toBe(url.origin);
    expect(landed.pathname, evil).toBe('/');
  }
  expectOnlyExpectedErrors(await errors());
});
