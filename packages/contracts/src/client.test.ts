import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createApiClient, type Transport, type TransportRequest } from './client.ts';
import { defineEndpoint } from './endpoint.ts';
import { endpoints, StatusSchema } from './endpoints/index.ts';
import { ApiError, ContractError, UNKNOWN_ERROR_CODE } from './errors.ts';
import { fetchTransport } from './transports/fetch.ts';
import { injectTransport } from './transports/inject.ts';

// Endpoint sintético com params, query e body, para exercitar o client sem depender da API.
const updateItem = defineEndpoint({
  id: 'test.updateItem',
  method: 'PATCH',
  path: '/api/items/:id/notes/:noteId',
  params: z.object({ id: z.string(), noteId: z.coerce.number().int() }),
  query: z.object({
    dryRun: z.boolean().optional(),
    limit: z.number().optional(),
    tag: z.string().nullish(),
  }),
  body: z.object({ amount: z.int(), label: z.string().default('sem nome') }),
  response: z.object({ ok: z.literal(true), amount: z.int() }),
  auth: 'authenticated',
  summary: 'teste',
});

const removeItem = defineEndpoint({
  id: 'test.removeItem',
  method: 'DELETE',
  path: '/api/items/:id',
  params: z.object({ id: z.string() }),
  response: z.undefined(),
  successStatus: 204,
  auth: 'authenticated',
  summary: 'teste',
});

function fakeTransport(response: { status: number; body: unknown }) {
  const sent: TransportRequest[] = [];
  const transport: Transport = {
    send: vi.fn(async (req: TransportRequest) => {
      sent.push(req);
      return response;
    }),
  };
  return { transport, sent };
}

describe('createApiClient', () => {
  it('interpola params com encode, serializa a query e envia o body original (sem defaults)', async () => {
    const { transport, sent } = fakeTransport({ status: 200, body: { ok: true, amount: 1990 } });
    const api = createApiClient(transport);

    const out = await api.call(updateItem, {
      params: { id: 'a b/c?', noteId: '7' },
      query: { dryRun: true, limit: 10, tag: null },
      body: { amount: 1990 },
    });

    expect(out).toEqual({ ok: true, amount: 1990 });
    expect(sent).toEqual([
      {
        method: 'PATCH',
        path: '/api/items/a%20b%2Fc%3F/notes/7',
        query: { dryRun: 'true', limit: '10' },
        body: { amount: 1990 },
      },
    ]);
  });

  it('entrada fora do contrato → ContractError(request) com o caminho prefixado, sem chamar o transporte', async () => {
    const { transport } = fakeTransport({ status: 200, body: {} });
    const api = createApiClient(transport);

    const err = await api
      .call(updateItem, {
        params: { id: 'x', noteId: '1' },
        query: {},
        body: { amount: 19.9 },
      })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ContractError);
    expect(err).toMatchObject({ endpointId: 'test.updateItem', phase: 'request' });
    expect((err as ContractError).issues.map((i) => i.path)).toEqual([['body', 'amount']]);
    expect(transport.send).not.toHaveBeenCalled();
  });

  it('query com valor não escalar → ContractError(request)', async () => {
    const loose = defineEndpoint({
      id: 'test.loose',
      method: 'GET',
      path: '/api/loose',
      query: z.record(z.string(), z.unknown()),
      response: z.object({}),
      auth: 'public',
      summary: 'teste',
    });
    const api = createApiClient(fakeTransport({ status: 200, body: {} }).transport);
    await expect(api.call(loose, { query: { ids: ['a', 'b'] } })).rejects.toMatchObject({
      name: 'ContractError',
      phase: 'request',
    });
  });

  it('resposta 2xx fora do schema → ContractError(response)', async () => {
    const api = createApiClient(fakeTransport({ status: 200, body: { status: 'ok?' } }).transport);
    const err = await api.call(endpoints.health, {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ContractError);
    expect(err).toMatchObject({ endpointId: 'system.health', phase: 'response' });
    expect((err as ContractError).issues.length).toBeGreaterThan(0);
  });

  it('erro no formato único → ApiError com status, code, message e details', async () => {
    const body = { error: { code: 'VALIDATION', message: 'Entrada inválida.', details: { n: 1 } } };
    const api = createApiClient(fakeTransport({ status: 400, body }).transport);
    const err = await api.call(endpoints.health, {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 400,
      code: 'VALIDATION',
      message: 'Entrada inválida.',
      details: { n: 1 },
    });
    expect((err as ApiError).toBody()).toEqual(body);
  });

  it('erro fora do formato → ApiError UNKNOWN com o corpo truncado em details', async () => {
    const html = `<html>${'x'.repeat(1000)}</html>`;
    const api = createApiClient(fakeTransport({ status: 502, body: html }).transport);
    const err = (await api.call(endpoints.health, {}).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(502);
    expect(err.code).toBe(UNKNOWN_ERROR_CODE);
    const truncated = (err.details as { body: string }).body;
    expect(truncated).toHaveLength(501);
    expect(truncated.endsWith('…')).toBe(true);
  });

  it('204 devolve undefined sem validar corpo', async () => {
    const { transport, sent } = fakeTransport({ status: 204, body: undefined });
    await expect(
      createApiClient(transport).call(removeItem, { params: { id: 'x' } }),
    ).resolves.toBeUndefined();
    expect(sent[0]).toEqual({ method: 'DELETE', path: '/api/items/x' });
  });

  it('erro de rede do transporte é propagado cru', async () => {
    const boom = new TypeError('fetch failed');
    const api = createApiClient({ send: () => Promise.reject(boom) });
    await expect(api.call(endpoints.health, {})).rejects.toBe(boom);
  });
});

describe('transportes', () => {
  it('fetchTransport: baseUrl sem barra final, credentials same-origin, JSON só com corpo', async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
      return new Response('não é json', { status: 200 });
    });
    const t = fetchTransport({ baseUrl: 'http://x.test/', fetch: fetchMock as typeof fetch });

    const res = await t.send({
      method: 'POST',
      path: '/api/a',
      query: { q: 'a b' },
      body: { n: 1 },
    });
    expect(res).toEqual({ status: 200, body: 'não é json' });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('http://x.test/api/a?q=a+b');
    expect(init).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      body: '{"n":1}',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
    });

    await t.send({ method: 'GET', path: '/api/b' });
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toEqual({ accept: 'application/json' });
  });

  it('injectTransport: payload serializado, corpo vazio vira undefined', async () => {
    const inject = vi.fn(async () => ({ statusCode: 204, body: '' }));
    const res = await injectTransport(inject).send({
      method: 'PUT',
      path: '/api/c',
      query: { a: '1' },
      body: { ok: true },
    });
    expect(res).toEqual({ status: 204, body: undefined });
    expect(inject).toHaveBeenCalledWith({
      method: 'PUT',
      url: '/api/c?a=1',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      payload: '{"ok":true}',
    });
  });
});

describe('endpoints do sistema', () => {
  it('health é público e status é autenticado', () => {
    expect(endpoints.health).toMatchObject({ method: 'GET', path: '/api/health', auth: 'public' });
    expect(endpoints.status).toMatchObject({
      method: 'GET',
      path: '/api/status',
      auth: 'authenticated',
    });
  });

  it('StatusSchema aceita horário com offset e recusa data de hoje fora de YYYY-MM-DD', () => {
    const base = {
      app: { name: 'yufin', version: '0.0.0', env: 'test' },
      db: { driver: 'pglite', migrationsApplied: 2, lastMigration: '0001_audit' },
      time: {
        now: '2026-09-30T12:00:00-03:00',
        today: '2026-09-30',
        timeZone: 'America/Sao_Paulo',
      },
      caller: { channel: 'mcp' },
      dashboardUrl: null,
    };
    expect(StatusSchema.safeParse(base).success).toBe(true);
    expect(
      StatusSchema.safeParse({ ...base, dashboardUrl: 'https://yufin.example.com' }).success,
    ).toBe(true);
    expect(
      StatusSchema.safeParse({ ...base, time: { ...base.time, today: '30/09/2026' } }).success,
    ).toBe(false);
    expect(StatusSchema.safeParse({ ...base, caller: { channel: 'root' } }).success).toBe(false);
  });
});
