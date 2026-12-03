import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

declare global {
  interface Window {
    __cspViolations?: string[];
  }
}

/**
 * Coleta erros de console, exceções não tratadas e violações de CSP (evento
 * `securitypolicyviolation`, registrado antes de qualquer script da página).
 */
export async function trackErrors(page: Page): Promise<() => Promise<string[]>> {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations?.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  return async () => {
    const csp = await page.evaluate(() => window.__cspViolations ?? []).catch(() => []);
    return [...errors, ...csp.map((v) => `csp: ${v}`)];
  };
}

/**
 * Nenhum erro além dos ruídos esperados, cada um declarado explicitamente pelo teste (ex.: o log do
 * navegador para um 401 que o fluxo provoca de propósito).
 */
export function expectOnlyExpectedErrors(errors: string[], expected: RegExp[] = []): void {
  expect(errors.filter((e) => !expected.some((re) => re.test(e)))).toEqual([]);
}

export const credentials = {
  password: process.env.E2E_WEB_PASSWORD ?? '',
};

/** Sem estouro horizontal no viewport (mobile-first). */
export async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** API com banco próprio para as telas com dados (`E2E_DATA_PORT`; ver playwright.config.ts). */
export const dataURL = `http://127.0.0.1:${process.env.E2E_DATA_PORT}`;

/** Fixture **sintética** do domínio (nunca `docs/extratos`). */
export const nubankFixture = (name: string) =>
  readFileSync(
    new URL(`../../../packages/domain/test/fixtures/nubank/${name}`, import.meta.url),
    'utf8',
  );

/**
 * Login pela API e importação de `conta.csv` + `fatura-fechada.csv` no servidor de dados.
 * Importar é idempotente: cada teste pode chamar de novo sem duplicar.
 */
export async function loginAndImport(page: Page): Promise<void> {
  const headers = { origin: dataURL };
  const login = await page.request.post(`${dataURL}/api/auth/login`, {
    headers,
    data: { password: credentials.password },
  });
  expect(login.status()).toBe(200);
  for (const body of [
    { fileName: 'conta.csv', content: nubankFixture('conta.csv') },
    {
      fileName: 'fatura-fechada.csv',
      content: nubankFixture('fatura-fechada.csv'),
      dueDate: '2026-03-08',
    },
  ]) {
    const res = await page.request.post(`${dataURL}/api/imports`, { headers, data: body });
    expect(res.status(), await res.text()).toBe(200);
  }
}
