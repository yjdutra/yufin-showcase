import { defineEndpoint, endpoints, StatusSchema } from '@yufin/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { API_BODY_LIMIT } from '../src/app.ts';
import { createInternalApiClient } from '../src/http/internal-caller.ts';
import { registerEndpoint } from '../src/http/register-endpoint.ts';
import { createFakeWebDist, FAKE_INDEX_HTML } from './helpers/fixtures.ts';
import { createTestApp, expectedMigrations, type TestApp } from './helpers/test-app.ts';

// Rota pública só de teste, para exercitar validação, limites de corpo e erro interno.
const echo = defineEndpoint({
  id: 'test.echo',
  method: 'POST',
  path: '/api/_test/echo',
  body: z.object({ amount: z.int() }),
  response: z.object({ amount: z.int() }),
  auth: 'public',
  summary: 'teste',
});
const boom = defineEndpoint({
  id: 'test.boom',
  method: 'GET',
  path: '/api/_test/boom',
  response: z.object({}),
  auth: 'public',
  summary: 'teste',
});
const TEST_PUBLIC = new Set(['POST /api/_test/echo', 'GET /api/_test/boom']);

let t: TestApp;
let web: ReturnType<typeof createFakeWebDist>;

beforeAll(async () => {
  web = createFakeWebDist();
  t = await createTestApp({
    env: { WEB_DIST: web.dir },
    extensions: [
      (app) => {
        registerEndpoint(app, echo, async ({ body }) => ({ amount: body.amount }));
        registerEndpoint(app, boom, async () => {
          throw new Error('select * from segredo where senha = $1');
        });
      },
    ],
  });
});
afterAll(async () => {
  await t.close();
  web.cleanup();
});

const html = { accept: 'text/html,application/xhtml+xml' };

describe('rotas do sistema', () => {
  it('GET /api/health → 200 { status: ok } sem autenticação', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('GET /api/status via caller interno → contrato válido, canal mcp e data de São Paulo', async () => {
    const api = createInternalApiClient(t.app, { channel: 'mcp', actor: 'teste' });
    const status = await api.call(endpoints.status, {});
    const migrations = expectedMigrations();
    expect(StatusSchema.parse(status)).toMatchObject({
      db: {
        driver: 'pglite',
        migrationsApplied: migrations.applied,
        lastMigration: migrations.last,
      },
      time: { now: '2026-10-01T02:59:59.000Z', today: '2026-09-30', timeZone: 'America/Sao_Paulo' },
      caller: { channel: 'mcp' },
      dashboardUrl: t.config.publicOrigin ?? null,
    });
  });
});

describe('deny-by-default no /api', () => {
  // Todas as rotas registradas, lidas do OpenAPI gerado (inclui as que vierem nas próximas etapas).
  function apiRoutes(): Array<{ method: string; url: string; key: string }> {
    const doc = t.app.swagger() as { paths: Record<string, Record<string, unknown>> };
    return Object.entries(doc.paths)
      .filter(([path]) => path.startsWith('/api'))
      .flatMap(([path, ops]) =>
        Object.keys(ops).map((m) => ({
          method: m.toUpperCase(),
          url: path.replace(/\{[^}]+\}/g, 'x'),
          key: `${m.toUpperCase()} ${path.replace(/\{([^}]+)\}/g, ':$1')}`,
        })),
      );
  }
  const publicByContract = new Set(
    Object.values(endpoints)
      .filter((e) => e.auth === 'public')
      .map((e) => `${e.method} ${e.path}`),
  );

  it('o OpenAPI enxerga as rotas do contrato', () => {
    const keys = apiRoutes().map((r) => r.key);
    for (const e of Object.values(endpoints)) expect(keys).toContain(`${e.method} ${e.path}`);
  });

  it('toda rota não pública responde 401 sem credencial, mesmo com x-yufin-channel: mcp forjado', async () => {
    const protectedRoutes = apiRoutes().filter(
      (r) => !publicByContract.has(r.key) && !TEST_PUBLIC.has(r.key),
    );
    expect(protectedRoutes.length).toBeGreaterThan(0);
    for (const r of protectedRoutes) {
      for (const headers of [{}, { 'x-yufin-channel': 'mcp', 'x-yufin-actor': 'claude-code' }]) {
        const res = await t.app.inject({
          method: r.method as 'GET',
          url: r.url,
          headers: { ...headers, 'content-type': 'application/json' },
          ...(r.method === 'GET' ? {} : { payload: '{}' }),
        });
        expect({ route: r.key, status: res.statusCode }).toEqual({ route: r.key, status: 401 });
        expect(res.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
      }
    }
  });

  it.each([['/%61pi/status'], ['/api/status?x=1'], ['/api/%73tatus']])(
    'variação de encoding não escapa do gate: %s → 401',
    async (url) => {
      const res = await t.app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(401);
    },
  );

  it('Bearer do MCP não autentica o /api', async () => {
    const res = await t.app.inject({
      method: 'GET',
      url: '/api/status',
      headers: { authorization: `Bearer ${'a'.repeat(43)}` },
    });
    expect(res.statusCode).toBe(401);
  });
});

describe('formato único de erro', () => {
  it.each([
    ['rota inexistente', 'GET', '/api/nao-existe', undefined, undefined, 404, 'NOT_FOUND'],
    [
      'validação Zod',
      'POST',
      '/api/_test/echo',
      'application/json',
      '{"amount":1.5}',
      400,
      'VALIDATION',
    ],
    [
      'JSON malformado',
      'POST',
      '/api/_test/echo',
      'application/json',
      '{"amount":',
      400,
      'BAD_REQUEST',
    ],
    [
      'media type sem parser',
      'POST',
      '/api/_test/echo',
      'application/xml',
      '<a/>',
      415,
      'UNSUPPORTED_MEDIA_TYPE',
    ],
    [
      'corpo acima de 1 MiB',
      'POST',
      '/api/_test/echo',
      'application/json',
      JSON.stringify({ amount: 1, pad: 'x'.repeat(API_BODY_LIMIT) }),
      413,
      'PAYLOAD_TOO_LARGE',
    ],
  ])('%s', async (_l, method, url, contentType, payload, status, code) => {
    const res = await t.app.inject({
      method: method as 'GET' | 'POST',
      url,
      ...(contentType ? { headers: { 'content-type': contentType } } : {}),
      ...(payload === undefined ? {} : { payload }),
    });
    expect(res.statusCode).toBe(status);
    expect(res.json()).toMatchObject({ error: { code } });
  });

  it('caminho feliz da rota de teste (o fio do registerEndpoint)', async () => {
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/_test/echo',
      payload: { amount: 1990 },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ amount: 1990 });
  });

  it('erro inesperado → 500 INTERNAL sem stack nem SQL', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/_test/boom' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'INTERNAL', message: 'Erro interno.' } });
    expect(res.body).not.toMatch(/segredo|select|at .*\.ts/i);
  });
});

describe('SPA servida pela API', () => {
  it.each([['/'], ['/contas/123?aba=extrato']])(
    'GET %s com Accept html → index.html no-cache',
    async (url) => {
      const res = await t.app.inject({ method: 'GET', url, headers: html });
      expect(res.statusCode).toBe(200);
      expect(res.body).toBe(FAKE_INDEX_HTML);
      expect(res.headers['cache-control']).toBe('no-cache');
    },
  );

  it('assets com hash são imutáveis', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/assets/app-abc123.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it.each([
    ['GET', '/api/nao-existe', html],
    ['GET', '/mcp/x', html],
    ['GET', '/contas', { accept: 'application/json' }],
    ['POST', '/contas', html],
  ])('%s %s não cai no fallback → 404 JSON', async (method, url, headers) => {
    const res = await t.app.inject({ method: method as 'GET', url, headers });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
  });

  it('GET /mcp com Accept html nunca devolve o index.html', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/mcp', headers: html });
    expect(res.body).not.toContain('spa-de-teste');
    expect(res.statusCode).toBe(503); // sem MCP_TOKEN_SHA256 neste app
  });
});
