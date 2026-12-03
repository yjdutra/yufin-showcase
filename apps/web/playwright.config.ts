import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import { hashPassword } from '../api/src/auth/password.ts';

// Fumaça da web contra a API real servindo o build (`WEB_DIST`), como no `pnpm serve`, mas isolada:
// porta livre aleatória (nunca a 3000/5173 do `pnpm dev`), PGlite em memória e env limpo (sem
// DATABASE_URL nem hash do MCP herdados do shell). A CSP é a real (helmet da API).
//
// Login web: senha gerada aqui, a cada execução (nunca `auth:setup`, que exige TTY).
// O runner gera e grava em `process.env` (E2E_*): os workers do Playwright herdam o ambiente do
// runner e, ao recarregar este arquivo, reaproveitam os mesmos valores. O build vem do turbo
// (`test:e2e` depende de `build`); rodando o Playwright direto, faça `pnpm --filter @yufin/web build`.

const dist = fileURLToPath(new URL('./dist/index.html', import.meta.url));
if (!existsSync(dist)) {
  throw new Error('apps/web/dist ausente: rode `pnpm --filter @yufin/web build` antes do e2e.');
}

function canListen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

/**
 * Porta livre **fora da faixa efêmera** do Linux (32768–60999). No `test:etapa`/`test:full` os
 * testes da API rodam ao mesmo tempo e fazem `listen(0)`: com `listen(0)` aqui também, o SO podia
 * entregar a mesma porta a um deles entre a escolha e o boot do webServer ("exited early").
 */
async function freePort(exclude: number[] = []): Promise<number> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const port = 20_000 + Math.floor(Math.random() * 10_000);
    if (!exclude.includes(port) && (await canListen(port))) return port;
  }
  throw new Error('nenhuma porta livre entre 20000 e 29999 para o e2e');
}

if (!process.env.E2E_PORT) process.env.E2E_PORT = String(await freePort());
// Segunda instância (banco próprio) para as telas com dados: as outras specs exigem banco vazio.
if (!process.env.E2E_DATA_PORT) {
  process.env.E2E_DATA_PORT = String(await freePort([Number(process.env.E2E_PORT)]));
}
if (!process.env.E2E_WEB_PASSWORD) {
  const password = randomBytes(18).toString('base64url');
  process.env.E2E_WEB_PASSWORD = password;
  process.env.E2E_WEB_PASSWORD_HASH = await hashPassword(password, {
    memoryKiB: 19_456,
    passes: 2,
    parallelism: 1,
  });
}

const port = Number(process.env.E2E_PORT);
const baseURL = `http://127.0.0.1:${port}`;
const dataPort = Number(process.env.E2E_DATA_PORT);

function apiServer(listenPort: number) {
  return {
    command: 'node ../api/src/main.ts',
    url: `http://127.0.0.1:${listenPort}/api/health`,
    reuseExistingServer: false,
    timeout: 30_000,
    stdout: 'ignore' as const,
    stderr: 'pipe' as const,
    env: {
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: String(listenPort),
      PGLITE_DIR: 'memory://',
      WEB_DIST: 'apps/web/dist',
      DATABASE_URL: '',
      MCP_TOKEN_SHA256: '',
      PUBLIC_ORIGIN: '',
      ALLOWED_HOSTS: '',
      TRUST_PROXY_HOPS: '',
      MIGRATION_DATABASE_URL: '',
      APP_DB_PASSWORD: '',
      RAILWAY_ENVIRONMENT_ID: '',
      LOG_LEVEL: 'warn',
      WEB_PASSWORD_HASH: process.env.E2E_WEB_PASSWORD_HASH ?? '',
      // Sincronização com o Pluggy sempre desligada no e2e (nunca rede externa; o e2e simula
      // `/api/sync/*` no navegador). Vazio = ausente para o `loadConfig`.
      PLUGGY_CLIENT_ID: '',
      PLUGGY_CLIENT_SECRET: '',
      PLUGGY_ITEM_ID: '',
    },
  };
}

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: [['list']],
  timeout: 15_000,
  expect: { timeout: 5_000 },
  use: {
    baseURL,
    browserName: 'chromium',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    trace: 'retain-on-failure',
  },
  // `e2e/ledger.e2e.ts` usa a segunda (`E2E_DATA_PORT`), onde importa as fixtures sintéticas.
  webServer: [apiServer(port), apiServer(dataPort)],
});
