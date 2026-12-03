import { expect, type Page, type Route, test } from '@playwright/test';
import {
  type SyncRunResult,
  SyncRunResultSchema,
  type SyncStatus,
  SyncStatusSchema,
} from '@yufin/contracts';
import {
  dataURL,
  expectNoHorizontalOverflow,
  expectOnlyExpectedErrors,
  loginAndImport,
  trackErrors,
} from './support.ts';

// Fumaça da Etapa 05: home com a sincronização automática ligada. O servidor de e2e não tem
// PLUGGY_* (sincronização desligada), então `/api/sync/*` é simulado aqui, com respostas validadas
// pelo contrato atual (mock fora do contrato faria a query cair no fallback em silêncio). O service
// worker do PWA fica bloqueado: o `page.route` não vê as requisições que passam por ele.

test.use({ baseURL: dataURL, serviceWorkers: 'block' });

const zero = {
  inserted: 0,
  adopted: 0,
  updated: 0,
  restored: 0,
  unchanged: 0,
  skippedUserDeleted: 0,
  warnings: 0,
};

function scenario() {
  const now = Date.now();
  const iso = (deltaMs: number) => new Date(now + deltaMs).toISOString();
  const consentError: SyncStatus = SyncStatusSchema.parse({
    enabled: true,
    running: false,
    lastRun: {
      startedAt: iso(-60_000),
      finishedAt: iso(-55_000),
      status: 'error',
      trigger: 'schedule',
      errorCode: 'PLUGGY_CONSENT_REQUIRED',
      counts: zero,
      operationId: null,
    },
    lastSuccessAt: iso(-6 * 3_600_000),
    nextRunAt: iso(3 * 3_600_000),
    consentExpiresAt: null,
    itemStatus: 'LOGIN_ERROR',
    lastTransactionDate: '2026-02-28',
  });
  const run: SyncRunResult = SyncRunResultSchema.parse({
    dryRun: false,
    startedAt: iso(-1_000),
    finishedAt: iso(0),
    window: { from: '2026-02-18', to: '2026-02-28' },
    counts: { ...zero, inserted: 2, unchanged: 10 },
    warnings: [],
    batchId: '0192f000-0000-7000-8000-000000000071',
    operationId: '0192f000-0000-7000-8000-000000000070',
  });
  const ok: SyncStatus = SyncStatusSchema.parse({
    ...consentError,
    lastRun: { ...consentError.lastRun, ...run, status: 'ok', trigger: 'manual', errorCode: null },
    lastSuccessAt: run.finishedAt,
    itemStatus: 'UPDATED',
  });
  return { consentError, run, ok };
}

async function mockSync(page: Page) {
  const s = scenario();
  let status = s.consentError;
  let runs = 0;
  const json = (route: Route, body: unknown) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/sync/status', (route) => json(route, status));
  await page.route('**/api/sync/run', (route) => {
    expect(route.request().method()).toBe('POST');
    runs += 1;
    status = s.ok;
    return json(route, s.run);
  });
  return { runs: () => runs };
}

async function homeWithSync(page: Page): Promise<void> {
  await loginAndImport(page);
  const sync = await mockSync(page);
  await page.goto('/?mes=2026-02');
  await expect(page.getByRole('heading', { level: 1, name: 'Visão geral' })).toBeVisible();
  await expect(page.getByText(/Atualizado automaticamente/)).toBeVisible();

  const band = page.locator('section[aria-label="Atualização automática"]');
  await expect(band).toContainText('A conexão com o Nubank expirou');
  await expect(band.getByRole('link', { name: 'meu.pluggy.ai' })).toHaveAttribute(
    'href',
    'https://meu.pluggy.ai',
  );
  await expectNoHorizontalOverflow(page);

  // "Atualizar agora": toast com os novos e a faixa some quando a execução dá certo.
  await page.getByRole('button', { name: 'Atualizar agora' }).click();
  await expect(page.getByText('2 lançamentos novos.')).toBeVisible();
  await expect(band).toHaveCount(0);
  expect(sync.runs()).toBe(1);
  await expectNoHorizontalOverflow(page);
}

test('celular 390×844: home com atualização automática, faixa de erro e "Atualizar agora"', async ({
  page,
}) => {
  const errors = await trackErrors(page);
  await homeWithSync(page);
  expectOnlyExpectedErrors(await errors());
});

test.describe('desktop 1280×800', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });

  test('home com atualização automática, faixa de erro e "Atualizar agora"', async ({ page }) => {
    const errors = await trackErrors(page);
    await homeWithSync(page);
    expectOnlyExpectedErrors(await errors());
  });
});
