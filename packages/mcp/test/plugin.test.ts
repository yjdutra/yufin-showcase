import { randomBytes } from 'node:crypto';
import type { AuthInfo } from '@modelcontextprotocol/server';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MCP_MAX_BODY_BYTES, yufinMcpPlugin } from '../src/http/plugin.ts';
import { createMcpCredentialVerifier, hashMcpToken } from '../src/http/verify-credential.ts';
import { fakeApi, sampleStatus } from './helpers/fake-api.ts';

// Recusas HTTP do plugin (Host, Origin, Bearer, 503, 405) via inject, com API falsa. O caminho feliz
// ponta a ponta (HTTP real + API + canal mcp) está em apps/api/test/mcp-e2e.test.ts.

const token = randomBytes(32).toString('base64url');
const auth = { authorization: `Bearer ${token}` };
const rpcHeaders = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};
const listTools = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function build(withHash = true) {
  const makeApiClient = vi.fn((_auth: AuthInfo) =>
    fakeApi({ 'system.status': () => sampleStatus() }),
  );
  app = Fastify({ logger: false });
  await app.register(yufinMcpPlugin, {
    verify: withHash ? createMcpCredentialVerifier([hashMcpToken(token)]) : null,
    allowedHosts: ['localhost'],
    allowedOrigins: [],
    version: '0.0.0-test',
    makeApiClient,
  });
  return { app, makeApiClient };
}

describe('yufinMcpPlugin', () => {
  it('sem hash configurado → 503 MCP_NOT_CONFIGURED, mesmo com token', async () => {
    const { app } = await build(false);
    const res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { ...auth, ...rpcHeaders },
      payload: listTools,
    });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({ error: { code: 'MCP_NOT_CONFIGURED' } });
  });

  it('sem token → 401 com WWW-Authenticate, e o factory do servidor nem é chamado', async () => {
    const { app, makeApiClient } = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: rpcHeaders,
      payload: listTools,
    });
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toBe('Bearer realm="yufin"');
    expect(makeApiClient).not.toHaveBeenCalled();
  });

  it('token válido na query string não autentica', async () => {
    const { app } = await build();
    const res = await app.inject({
      method: 'POST',
      url: `/mcp?access_token=${token}&token=${token}`,
      headers: rpcHeaders,
      payload: listTools,
    });
    expect(res.statusCode).toBe(401);
  });

  it.each([
    ['Host fora da lista', { host: 'evil.example' }],
    ['Origin de outra página', { origin: 'http://localhost:5173' }],
  ])('%s → 403, mesmo com token válido', async (_label, extra) => {
    const { app, makeApiClient } = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { ...auth, ...rpcHeaders, ...extra },
      payload: listTools,
    });
    expect(res.statusCode).toBe(403);
    expect(makeApiClient).not.toHaveBeenCalled();
  });

  it('corpo acima de 4 MiB → 413 com token; sem token → 401 antes de ler o corpo', async () => {
    const { app } = await build();
    const big = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'x',
      params: { pad: 'x'.repeat(MCP_MAX_BODY_BYTES) },
    });
    const withToken = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { ...auth, ...rpcHeaders },
      payload: big,
    });
    expect(withToken.statusCode).toBe(413);
    const anonymous = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: rpcHeaders,
      payload: big,
    });
    expect(anonymous.statusCode).toBe(401);
  });

  it('GET e DELETE autenticados → 405 (modo stateless, sem sessão nem SSE)', async () => {
    const { app } = await build();
    for (const method of ['GET', 'DELETE'] as const) {
      const res = await app.inject({
        method,
        url: '/mcp',
        headers: { ...auth, accept: 'text/event-stream' },
      });
      expect(res.statusCode).toBe(405);
    }
  });

  it('POST autenticado chega ao servidor com a credencial verificada (token nunca repassado)', async () => {
    const { app, makeApiClient } = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { ...auth, ...rpcHeaders },
      payload: listTools,
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('get_status');
    expect(makeApiClient).toHaveBeenCalledTimes(1);
    const authInfo = makeApiClient.mock.calls[0]?.[0];
    expect(authInfo?.token).toBe('[redacted]');
    expect(authInfo?.clientId).toMatch(/^claude-code#[0-9a-f]{8}$/);
  });
});
