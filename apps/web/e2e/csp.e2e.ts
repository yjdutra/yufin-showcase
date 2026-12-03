import { expect, test } from '@playwright/test';
import { trackErrors } from './support.ts';

// A CSP real (helmet da API) não pode registrar nenhuma violação. Regressão do G1 da Etapa 02: a
// sonda de JIT do Zod 4 (`new Function('')`) gerava `script-src eval`; o web liga
// `z.config({ jitless: true })` em `src/zod-config.ts`, antes de qualquer schema.
test('CSP: a tela de login carrega sem nenhuma violação de CSP', async ({ page }) => {
  const errors = await trackErrors(page);
  await page.goto('/login');
  await expect(page.getByRole('heading', { level: 1, name: 'Entrar' })).toBeVisible();
  expect((await errors()).filter((e) => e.startsWith('csp:'))).toEqual([]);
});
