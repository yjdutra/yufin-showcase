import {
  Client,
  InMemoryTransport,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { createApiClient, StatusSchema } from '@yufin/contracts';
import { createYufinMcp } from '@yufin/mcp';
import { desc } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { operations } from '../src/db/schema/index.ts';
import { newMcpCredential } from './helpers/fixtures.ts';
import { createTestApp, expectedMigrations, type TestApp } from './helpers/test-app.ts';

// Ponta a ponta por HTTP real (porta aleatória, PGlite em memória): client MCP oficial → /mcp →
// tool → caller interno → /api/status. As recusas que não dependem do wiring estão em
// packages/mcp/test/plugin.test.ts.

const cred = newMcpCredential();
const rotated = newMcpCredential();
let t: TestApp;
let mcpUrl: URL;

beforeAll(async () => {
  t = await createTestApp({ env: { MCP_TOKEN_SHA256: `${cred.hash},${rotated.hash}` } });
  const address = await t.app.listen({ host: '127.0.0.1', port: 0 });
  mcpUrl = new URL('/mcp', address);
});
afterAll(async () => {
  await t.close();
});

async function connect(token: string): Promise<Client> {
  const client = new Client({ name: 'yufin-e2e', version: '0.0.0' });
  const transport = new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

/** Tools que o `createYufinMcp` registra (a fonte da verdade da lista; não fixa por etapa). */
async function registeredToolNames(): Promise<string[]> {
  const server = createYufinMcp({
    version: '0',
    api: createApiClient({ send: () => Promise.reject(new Error('sem API')) }),
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'lista', version: '0' });
  await server.connect(serverSide);
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  await client.close();
  await server.close();
  return tools.map((tool) => tool.name).sort();
}

const initialize = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'raw', version: '0' },
  },
});

function post(url: URL | string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: initialize,
  });
}

describe('MCP ponta a ponta via HTTP', () => {
  it('client oficial: listTools e get_status com canal mcp, banco pglite e data de SP', async () => {
    const client = await connect(cred.token);
    try {
      const { tools } = await client.listTools();
      const names = tools.map((tool) => tool.name).sort();
      expect(names).toEqual(await registeredToolNames());
      expect(names).toEqual(
        expect.arrayContaining(['get_status', 'revoke_web_sessions', 'import_statements']),
      );

      const res = await client.callTool({ name: 'get_status', arguments: {} });
      expect(res.isError).toBeFalsy();
      expect(StatusSchema.parse(res.structuredContent)).toMatchObject({
        db: { driver: 'pglite', migrationsApplied: expectedMigrations().applied },
        time: { today: '2026-09-30', timeZone: 'America/Sao_Paulo' },
        caller: { channel: 'mcp' },
      });
    } finally {
      await client.close();
    }
  });

  it('revoke_web_sessions pelo HTTP: { revoked } e operação gravada com canal mcp', async () => {
    const client = await connect(cred.token);
    try {
      const res = await client.callTool({ name: 'revoke_web_sessions', arguments: {} });
      expect(res.isError).toBeFalsy();
      expect(res.structuredContent).toEqual({ revoked: 0 });
    } finally {
      await client.close();
    }
    const [op] = await t.db.db
      .select()
      .from(operations)
      .orderBy(desc(operations.createdAt))
      .limit(1);
    expect(op).toMatchObject({ channel: 'mcp', action: 'auth.sessions.revoke' });
  });

  it('o segundo hash (rotação) também autentica', async () => {
    const client = await connect(rotated.token);
    await client.close();
  });

  it('client oficial com token errado não conecta', async () => {
    await expect(connect(newMcpCredential().token)).rejects.toThrow();
  });

  it('sem token → 401 com WWW-Authenticate', async () => {
    const res = await post(mcpUrl);
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBe('Bearer realm="yufin"');
  });

  it('token errado → 401', async () => {
    const res = await post(mcpUrl, { authorization: `Bearer ${newMcpCredential().token}` });
    expect(res.status).toBe(401);
  });

  it('token válido só na query string → 401', async () => {
    const url = new URL(mcpUrl);
    url.searchParams.set('access_token', cred.token);
    url.searchParams.set('token', cred.token);
    expect((await post(url)).status).toBe(401);
  });

  it.each([['https://evil.example'], ['http://localhost:5173']])(
    'Origin %s → 403, mesmo com token válido (dev: nenhuma Origin aceita)',
    async (origin) => {
      const res = await post(mcpUrl, { authorization: `Bearer ${cred.token}`, origin });
      expect(res.status).toBe(403);
    },
  );

  it('o Bearer do MCP não abre o /api por HTTP', async () => {
    const res = await fetch(new URL('/api/status', mcpUrl), {
      headers: { authorization: `Bearer ${cred.token}`, 'x-yufin-channel': 'mcp' },
    });
    expect(res.status).toBe(401);
  });
});
