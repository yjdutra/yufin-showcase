import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newMcpCredential, newWebCredential, type WebCredential } from './helpers/fixtures.ts';

// O log REAL do processo (main.ts → pino → stdout), não só o serializer: sobe a API num
// subprocesso com LOG_LEVEL=trace, percorre os caminhos sensíveis (login com senha errada,
// sucesso, status com cookie, logout, novo login, revoke pelo MCP, Bearer no /api, token na query
// do /mcp) e confere que nenhum segredo aparece em stdout/stderr.

const API_DIR = fileURLToPath(new URL('..', import.meta.url));

let cred: WebCredential;
const mcp = newMcpCredential();
let child: ChildProcess;
let output = '';
let base = '';
const secrets: Record<string, string> = {};

beforeAll(async () => {
  cred = await newWebCredential();
  child = spawn(process.execPath, ['src/main.ts'], {
    cwd: API_DIR,
    env: {
      PATH: process.env.PATH,
      NODE_ENV: 'test',
      HOST: '127.0.0.1',
      PORT: '0',
      PGLITE_DIR: 'memory://',
      LOG_LEVEL: 'trace',
      MCP_TOKEN_SHA256: mcp.hash,
      ...cred.env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout?.setEncoding('utf8');
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => {
    output += chunk;
  });
  base = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`API não subiu:\n${output}`)), 20_000);
    child.stdout?.on('data', (chunk: string) => {
      output += chunk;
      const m = /Server listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(output);
      if (m?.[1]) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.once('exit', (code) => reject(new Error(`API saiu (${code}):\n${output}`)));
  });
}, 30_000);

afterAll(async () => {
  if (child.exitCode === null) {
    child.kill('SIGTERM');
    await once(child, 'exit');
  }
});

function post(path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(new URL(path, base), {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base, ...headers },
    body: JSON.stringify(body),
  });
}

describe('log do processo sem segredos', () => {
  it('percorre os caminhos de auth e nada sensível aparece em stdout/stderr', async () => {
    const wrongPassword = `${cred.password}-errada`;
    Object.assign(secrets, {
      senha: cred.password,
      'senha errada': wrongPassword,
      'hash PHC': cred.passwordHash,
      'token MCP': mcp.token,
    });

    expect((await post('/api/auth/login', { password: wrongPassword })).status).toBe(401);
    const ok = await post('/api/auth/login', { password: cred.password });
    expect(ok.status).toBe(200);
    const cookie = (ok.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    secrets.cookie = cookie.split('=')[1] ?? '';
    expect(secrets.cookie).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const status = await fetch(new URL('/api/status', base), { headers: { cookie } });
    expect(await status.json()).toMatchObject({ caller: { channel: 'web' } });
    const logout = await fetch(new URL('/api/auth/logout', base), {
      method: 'POST',
      headers: { cookie, origin: base },
    });
    expect(logout.status).toBe(204);

    const second = await post('/api/auth/login', { password: cred.password });
    expect(second.status).toBe(200);
    secrets['cookie 2'] = ((second.headers.get('set-cookie') ?? '').split(';')[0] ?? '').split(
      '=',
    )[1] as string;

    const client = new Client({ name: 'qa-log', version: '0.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL('/mcp', base), {
        requestInit: { headers: { authorization: `Bearer ${mcp.token}` } },
      }),
    );
    try {
      const res = await client.callTool({ name: 'revoke_web_sessions', arguments: {} });
      expect(res.structuredContent).toEqual({ revoked: 1 });
    } finally {
      await client.close();
    }

    const bearer = await fetch(new URL('/api/status', base), {
      headers: { authorization: `Bearer ${mcp.token}` },
    });
    expect(bearer.status).toBe(401);
    const query = await fetch(new URL(`/mcp?access_token=${mcp.token}`, base), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(query.status).toBe(401);

    child.kill('SIGTERM');
    await once(child, 'exit');

    // O log não está vazio: os eventos esperados foram registrados.
    expect(output).toMatch(/"reason":"password"/);
    expect(output).toMatch(/"msg":"login ok"/);
    expect(output).toMatch(/"msg":"logout"/);
    expect(output).toMatch(/"channel":"mcp".*"msg":"sessões web revogadas"/);

    for (const [name, value] of Object.entries(secrets)) {
      expect({ name, found: output.includes(value) }).toEqual({ name, found: false });
    }
    expect(output).not.toMatch(/set-cookie|"cookie":"(?!\[redacted\])/i);
  }, 30_000);
});
