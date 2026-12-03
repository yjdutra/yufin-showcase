import { createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { ApiError, endpoints, SessionInfoSchema } from '@yufin/contracts';
import { desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog, authSessions, operations } from '../src/db/schema/index.ts';
import { createInternalApiClient } from '../src/http/internal-caller.ts';
import { newWebCredential, type WebCredential } from './helpers/fixtures.ts';
import { createTestApp, FIXED_NOW, prodTestConfig, type TestApp } from './helpers/test-app.ts';

// Contrato da autenticação web (ADR 0010) via inject sobre PGlite em memória, com relógio falso.
// Cada teste usa um IP próprio (`remoteAddress`): o rate limit (relógio real) e o throttle (relógio
// falso) são por IP.

const DAY = 24 * 60 * 60_000;
const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

let cred: WebCredential;
let now = FIXED_NOW;
const clock = () => now;
const advance = (ms: number) => {
  now = new Date(now.getTime() + ms);
};
let t: TestApp;

let ipSeq = 0;
const nextIp = () => `10.20.${Math.floor(++ipSeq / 250)}.${ipSeq % 250}`;

beforeAll(async () => {
  cred = await newWebCredential();
  t = await createTestApp({ env: cred.env, clock });
});
afterAll(async () => {
  await t.close();
});

function login(
  app: FastifyInstance,
  body: unknown,
  ip: string,
  headers: Record<string, string> = {},
) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    remoteAddress: ip,
    headers: { 'content-type': 'application/json', ...headers },
    payload: JSON.stringify(body),
  });
}

/** Login com sucesso; devolve o `name=value` do cookie para reenviar. */
async function loginOk(app: FastifyInstance = t.app, ip = nextIp()): Promise<string> {
  const res = await login(app, { password: cred.password }, ip);
  expect(res.statusCode).toBe(200);
  const cookie = res.cookies[0];
  if (!cookie) throw new Error('login sem cookie');
  return `${cookie.name}=${cookie.value}`;
}

function getStatus(cookie?: string, app: FastifyInstance = t.app) {
  return app.inject({
    method: 'GET',
    url: '/api/status',
    ...(cookie ? { headers: { cookie } } : {}),
  });
}

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  return ((await t.db.db.execute(query)) as unknown as { rows: T[] }).rows;
}

describe('login', () => {
  it('ok (dev/http): cookie yufin_session HttpOnly, Strict, Path=/, 30 d, sem Secure; corpo SessionInfo', async () => {
    const ip = nextIp();
    const res = await login(t.app, { password: cred.password }, ip);
    expect(res.statusCode).toBe(200);

    const raw = String(res.headers['set-cookie']);
    expect(raw).not.toMatch(/;\s*secure/i);
    expect(raw).not.toMatch(/;\s*domain=/i);
    expect(res.cookies).toEqual([
      expect.objectContaining({
        name: 'yufin_session',
        path: '/',
        httpOnly: true,
        sameSite: 'Strict',
        maxAge: SESSION_MAX_AGE,
      }),
    ]);
    const token = res.cookies[0]?.value ?? '';
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const info = SessionInfoSchema.parse(res.json());
    expect(Date.parse(info.expiresAt) - now.getTime()).toBe(30 * DAY);
    expect(Date.parse(info.idleExpiresAt) - now.getTime()).toBe(7 * DAY);

    // O banco guarda só o sha256 do token, com IP e user agent.
    const [row] = await t.db.db.select().from(authSessions).where(eq(authSessions.id, info.id));
    expect(row?.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row?.ip).toBe(ip);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('/api/status com o cookie → canal web; /api/auth/session → autenticado', async () => {
    const cookie = await loginOk();
    const status = await getStatus(cookie);
    expect(status.statusCode).toBe(200);
    expect(status.json()).toMatchObject({ caller: { channel: 'web' }, app: { env: 'test' } });

    const session = await t.app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { cookie },
    });
    expect(session.json()).toMatchObject({
      authenticated: true,
      session: { id: expect.any(String) },
    });
  });

  it('senha errada → 401 INVALID_CREDENTIALS sem cookie; respostas idênticas entre tentativas', async () => {
    const ip = nextIp();
    const attempts = [
      { password: `${cred.password}x` },
      { password: cred.password.slice(1) },
      { password: 'errada' },
    ];
    const responses = [];
    for (const body of attempts) responses.push(await login(t.app, body, ip));
    for (const res of responses) {
      expect(res.statusCode).toBe(401);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(res.body).toBe(responses[0]?.body);
    }
    expect(responses[0]?.json()).toEqual({
      error: { code: 'INVALID_CREDENTIALS', message: 'Senha incorreta.' },
    });
  });

  it('corpo com campo extra (ex.: totp antigo) é aceito e ignorado', async () => {
    const res = await login(t.app, { password: cred.password, totp: '123456' }, nextIp());
    expect(res.statusCode).toBe(200);
  });

  it('throttle: 5 falhas seguidas → a 6ª (mesmo com a senha certa) dá 429 + Retry-After 60; depois do bloqueio entra', async () => {
    const ip = nextIp();
    for (let i = 0; i < 5; i++) {
      const res = await login(t.app, { password: 'errada' }, ip);
      expect(res.statusCode).toBe(401);
    }
    const blocked = await login(t.app, { password: cred.password }, ip);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBe('60');
    expect(blocked.json()).toEqual({
      error: {
        code: 'TOO_MANY_ATTEMPTS',
        message: expect.any(String),
        details: { retryAfterSeconds: 60 },
      },
    });
    // Outro IP não é afetado (não há bloqueio global).
    expect((await login(t.app, { password: cred.password }, nextIp())).statusCode).toBe(200);

    advance(60_000);
    expect((await login(t.app, { password: cred.password }, ip)).statusCode).toBe(200);
  });

  it('rate limit: a 11ª requisição no minuto dá 429 com Retry-After = details.retryAfterSeconds', async () => {
    const ip = nextIp();
    for (let i = 0; i < 10; i++) {
      // Corpo inválido: não chega ao throttle nem ao argon2, mas conta no rate limit.
      expect((await login(t.app, {}, ip)).statusCode).toBe(400);
    }
    const res = await login(t.app, { password: cred.password }, ip);
    expect(res.statusCode).toBe(429);
    const body = res.json() as { error: { code: string; details: { retryAfterSeconds: number } } };
    expect(body.error.code).toBe('TOO_MANY_ATTEMPTS');
    expect(body.error.details.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(body.error.details.retryAfterSeconds).toBeLessThanOrEqual(60);
    expect(res.headers['retry-after']).toBe(String(body.error.details.retryAfterSeconds));
  });

  it('sem credenciais configuradas → 503 AUTH_NOT_CONFIGURED', async () => {
    const bare = await createTestApp({ db: t.db, clock });
    try {
      const res = await login(bare.app, { password: 'x' }, nextIp());
      expect(res.statusCode).toBe(503);
      expect(res.json()).toMatchObject({ error: { code: 'AUTH_NOT_CONFIGURED' } });
    } finally {
      await bare.close();
    }
  });

  it('o MCP (caller interno) não faz login → 400', async () => {
    const api = createInternalApiClient(t.app, { channel: 'mcp', actor: 'claude-code#teste' });
    const err = await api
      .call(endpoints.authLogin, { body: { password: cred.password } })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 400, code: 'BAD_REQUEST' });
  });
});

describe('logout, expiração e rotação de credencial', () => {
  it('logout: 204, apaga o cookie, revoga a linha; o cookie antigo dá 401', async () => {
    const cookie = await loginOk();
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(204);
    expect(res.cookies).toEqual([
      expect.objectContaining({ name: 'yufin_session', value: '', path: '/' }),
    ]);
    const cleared = res.cookies[0];
    expect(
      cleared?.maxAge === 0 ||
        (cleared?.expires instanceof Date && cleared.expires.getTime() <= Date.now()),
    ).toBe(true);

    expect((await getStatus(cookie)).statusCode).toBe(401);
    const again = await t.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie },
    });
    expect(again.statusCode).toBe(401);

    const hash = createHash('sha256')
      .update(cookie.split('=')[1] ?? '')
      .digest('hex');
    const [row] = await t.db.db.select().from(authSessions).where(eq(authSessions.tokenHash, hash));
    expect(row).toMatchObject({ revokedReason: 'logout', revokedBy: 'web' });
  });

  it('7 dias sem uso → 401; /api/auth/session responde não autenticado e apaga o cookie', async () => {
    const cookie = await loginOk();
    advance(7 * DAY - 60_000);
    expect((await getStatus(cookie)).statusCode).toBe(200); // uso renova o idle
    advance(7 * DAY);
    const res = await getStatus(cookie);
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });

    const session = await t.app.inject({
      method: 'GET',
      url: '/api/auth/session',
      headers: { cookie },
    });
    expect(session.statusCode).toBe(200);
    expect(session.json()).toEqual({ authenticated: false });
    expect(session.cookies).toEqual([
      expect.objectContaining({ name: 'yufin_session', value: '' }),
    ]);
  });

  it('30 dias absolutos, mesmo com uso frequente → 401', async () => {
    const cookie = await loginOk();
    for (let day = 6; day <= 24; day += 6) {
      advance(6 * DAY);
      expect((await getStatus(cookie)).statusCode).toBe(200);
    }
    advance(6 * DAY - 1000);
    expect((await getStatus(cookie)).statusCode).toBe(200);
    advance(1000); // exatamente 30 d depois do login
    expect((await getStatus(cookie)).statusCode).toBe(401);
  });

  it('rotação de senha (novo WEB_PASSWORD_HASH) invalida a sessão existente', async () => {
    const cookie = await loginOk();
    const other = await newWebCredential();
    const rotated = await createTestApp({ db: t.db, clock, env: other.env });
    try {
      expect((await getStatus(cookie, rotated.app)).statusCode).toBe(401);
      expect((await getStatus(cookie)).statusCode).toBe(200); // a credencial antiga ainda vale nela
      // Mesmo app rotacionado: a senha nova entra, a antiga não.
      const ip = nextIp();
      expect((await login(rotated.app, { password: cred.password }, ip)).statusCode).toBe(401);
      expect((await login(rotated.app, { password: other.password }, ip)).statusCode).toBe(200);
    } finally {
      await rotated.close();
    }
  });
});

describe('revogação de sessões', () => {
  it('pelo MCP (caller interno): scope all revoga todas, grava operations canal mcp, nada no audit_log', async () => {
    const a = await loginOk();
    const b = await loginOk();
    const [{ active } = { active: 0 }] = await rows<{ active: number }>(
      sql`select count(*)::int as active from auth_sessions where revoked_at is null and expires_at > ${now.toISOString()}`,
    );
    const auditBefore = await t.db.db.$count(auditLog);

    const api = createInternalApiClient(t.app, { channel: 'mcp', actor: 'claude-code#teste' });
    const result = await api.call(endpoints.authRevokeSessions, { body: { scope: 'all' } });
    expect(result).toEqual({ revoked: active });
    expect(active).toBeGreaterThanOrEqual(2);

    const [op] = await t.db.db
      .select()
      .from(operations)
      .orderBy(desc(operations.createdAt))
      .limit(1);
    expect(op).toMatchObject({
      channel: 'mcp',
      actor: 'claude-code#teste',
      action: 'auth.sessions.revoke',
    });
    expect(await t.db.db.$count(auditLog)).toBe(auditBefore);
    for (const cookie of [a, b]) expect((await getStatus(cookie)).statusCode).toBe(401);
    const revokedByMcp = await rows<{ n: number }>(
      sql`select count(*)::int as n from auth_sessions where revoked_by = 'mcp' and revoked_reason = 'revoke_all'`,
    );
    expect(revokedByMcp[0]?.n).toBe(active);
  });

  it('pelo MCP com scope others → 400 (o MCP não tem sessão própria)', async () => {
    const api = createInternalApiClient(t.app, { channel: 'mcp', actor: 'claude-code#teste' });
    const err = await api
      .call(endpoints.authRevokeSessions, { body: { scope: 'others' } })
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 400, code: 'BAD_REQUEST' });
  });

  it('pela web com scope others: mantém a sessão atual, derruba as outras (operations canal web)', async () => {
    const mine = await loginOk();
    const other = await loginOk();
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/sessions/revoke',
      headers: { cookie: mine, 'content-type': 'application/json' },
      payload: { scope: 'others' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ revoked: 1 });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect((await getStatus(mine)).statusCode).toBe(200);
    expect((await getStatus(other)).statusCode).toBe(401);
    const [op] = await t.db.db
      .select()
      .from(operations)
      .orderBy(desc(operations.createdAt))
      .limit(1);
    expect(op).toMatchObject({ channel: 'web', action: 'auth.sessions.revoke' });
    expect(op?.actor).toMatch(/^web#/);
  });
  it('pela web com scope all: derruba inclusive a atual e apaga o cookie', async () => {
    const mine = await loginOk();
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/sessions/revoke',
      headers: { cookie: mine, 'content-type': 'application/json' },
      payload: { scope: 'all' },
    });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { revoked: number }).revoked).toBeGreaterThanOrEqual(1);
    expect(res.cookies).toEqual([expect.objectContaining({ name: 'yufin_session', value: '' })]);
    expect((await getStatus(mine)).statusCode).toBe(401);
  });
});

describe('deny-by-default nas rotas novas', () => {
  it('contrato: login e session públicas; logout e revoke autenticadas', () => {
    expect(endpoints.authLogin.auth).toBe('public');
    expect(endpoints.authSession.auth).toBe('public');
    expect(endpoints.authLogout.auth).toBe('authenticated');
    expect(endpoints.authRevokeSessions.auth).toBe('authenticated');
  });

  it.each([
    ['sem cookie', undefined],
    ['cookie com lixo', 'yufin_session=lixo'],
    ['token bem formado e desconhecido', `yufin_session=${'a'.repeat(43)}`],
    ['cookie de produção num app http', `__Host-yufin_session=${'a'.repeat(43)}`],
  ])('%s: logout e revoke → 401 UNAUTHENTICATED; session → não autenticado', async (_l, cookie) => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (cookie) headers.cookie = cookie;
    for (const url of ['/api/auth/logout', '/api/auth/sessions/revoke']) {
      const res = await t.app.inject({ method: 'POST', url, headers, payload: { scope: 'all' } });
      expect({ url, status: res.statusCode }).toEqual({ url, status: 401 });
      expect(res.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
    }
    const session = await t.app.inject({
      method: 'GET',
      url: '/api/auth/session',
      ...(cookie ? { headers: { cookie } } : {}),
    });
    expect(session.json()).toEqual({ authenticated: false });
  });
});

/** Requisição HTTP crua (controle total de Origin/Content-Type, sem o que o fetch acrescenta). */
function raw(
  base: string,
  opts: { method: string; path: string; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      new URL(opts.path, base),
      { method: opts.method, headers: opts.headers ?? {} },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          data += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on('error', reject);
    if (opts.body !== undefined) req.write(opts.body);
    req.end();
  });
}

describe('CSRF pela rede (listen)', () => {
  let base: string;
  beforeAll(async () => {
    base = await t.app.listen({ host: '127.0.0.1', port: 0 });
  });

  const json = { 'content-type': 'application/json' };
  const badBody = JSON.stringify({ password: 'errada' });

  it.each([
    ['sem Origin', {}],
    ['Origin de outro site', { origin: 'https://evil.example' }],
    ['Origin "null"', { origin: 'null' }],
    ['Origin com outra porta', { origin: 'http://127.0.0.1:1' }],
  ])('login %s → 403 ORIGIN_REJECTED', async (_l, headers) => {
    const res = await raw(base, {
      method: 'POST',
      path: '/api/auth/login',
      headers: { ...json, ...headers },
      body: badBody,
    });
    expect(res.status).toBe(403);
    expect(JSON.parse(res.body)).toMatchObject({ error: { code: 'ORIGIN_REJECTED' } });
  });

  it('Origin igual ao Host passa do CSRF (credencial errada → 401)', async () => {
    const res = await raw(base, {
      method: 'POST',
      path: '/api/auth/login',
      headers: { ...json, origin: base },
      body: badBody,
    });
    expect(res.status).toBe(401);
  });

  it('Origin certo com text/plain → 415 (também via inject)', async () => {
    const res = await raw(base, {
      method: 'POST',
      path: '/api/auth/login',
      headers: { 'content-type': 'text/plain', origin: base },
      body: badBody,
    });
    expect(res.status).toBe(415);
    expect(JSON.parse(res.body)).toMatchObject({ error: { code: 'UNSUPPORTED_MEDIA_TYPE' } });

    const injected = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'text/plain' },
      payload: badBody,
    });
    expect(injected.statusCode).toBe(415);
  });

  it('logout com sessão válida mas sem Origin → 403 (a sessão continua)', async () => {
    const cookie = await loginOk();
    const res = await raw(base, { method: 'POST', path: '/api/auth/logout', headers: { cookie } });
    expect(res.status).toBe(403);
    expect((await getStatus(cookie)).statusCode).toBe(200);
  });

  it('GET não exige Origin', async () => {
    const res = await raw(base, { method: 'GET', path: '/api/auth/session' });
    expect(res.status).toBe(200);
  });
});

describe('cabeçalhos de segurança', () => {
  function csp(header: unknown): Record<string, string> {
    return Object.fromEntries(
      String(header)
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const [name, ...values] = d.split(/\s+/);
          return [name ?? '', values.join(' ')];
        }),
    );
  }

  it('dev/test: CSP estrita, sem HSTS nem upgrade-insecure-requests; /api no-store', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/health' });
    expect(csp(res.headers['content-security-policy'])).toEqual({
      'default-src': "'self'",
      'script-src': "'self'",
      'script-src-attr': "'none'",
      'style-src': "'self'",
      'img-src': "'self' data:",
      'font-src': "'self'",
      'connect-src': "'self'",
      'manifest-src': "'self'",
      'worker-src': "'self'",
      'object-src': "'none'",
      'base-uri': "'self'",
      'form-action': "'self'",
      'frame-ancestors': "'none'",
    });
    expect(res.headers['strict-transport-security']).toBeUndefined();
    expect(res.headers).toMatchObject({
      'referrer-policy': 'no-referrer',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-resource-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    });
  });
});

describe('produção (config de prod sobre PGlite)', () => {
  let p: TestApp;
  beforeAll(async () => {
    p = await createTestApp({
      config: prodTestConfig(cred.env),
      clock,
      extensions: [
        (app) => {
          app.get('/_test/ip', async (req) => ({ ip: req.ip }));
        },
      ],
    });
  });
  afterAll(async () => {
    await p.close();
  });

  it('HSTS 1 ano + includeSubDomains e upgrade-insecure-requests', async () => {
    const res = await p.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(String(res.headers['content-security-policy'])).toMatch(/upgrade-insecure-requests/);
  });

  it('login: cookie __Host-yufin_session com Secure, Path=/, sem Domain', async () => {
    const res = await login(p.app, { password: cred.password }, nextIp());
    expect(res.statusCode).toBe(200);
    const header = String(res.headers['set-cookie']);
    expect(header).toMatch(/^__Host-yufin_session=[A-Za-z0-9_-]{43}; /);
    expect(header).toMatch(/; Secure/);
    expect(header).toMatch(/; HttpOnly/);
    expect(header).toMatch(/; SameSite=Strict/);
    expect(header).toMatch(/; Path=\//);
    expect(header).not.toMatch(/Domain=/i);
    const cookie = header.split(';')[0] ?? '';
    const status = await getStatus(cookie, p.app);
    expect(status.json()).toMatchObject({ caller: { channel: 'web' }, app: { env: 'production' } });
    // O cookie de dev (sem __Host-) não vale em produção.
    expect((await getStatus(cookie.replace('__Host-', ''), p.app)).statusCode).toBe(401);
  });

  it('pela rede, só Origin == PUBLIC_ORIGIN passa (Origin igual ao Host não basta)', async () => {
    const base = await p.app.listen({ host: '127.0.0.1', port: 0 });
    const body = JSON.stringify({ password: 'errada' });
    const send = (origin: string) =>
      raw(base, {
        method: 'POST',
        path: '/api/auth/login',
        headers: { 'content-type': 'application/json', origin },
        body,
      });
    expect((await send(base)).status).toBe(403);
    expect((await send('https://yufin.example')).status).toBe(401);
  });

  it('trustProxy 1 hop: req.ip é o último X-Forwarded-For (o que o edge acrescenta)', async () => {
    const res = await p.app.inject({
      method: 'GET',
      url: '/_test/ip',
      remoteAddress: '10.0.0.1',
      headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.7' },
    });
    expect(res.json()).toEqual({ ip: '203.0.113.7' });
    const noProxy = await t.app.inject({
      method: 'GET',
      url: '/api/health',
      remoteAddress: '10.0.0.1',
      headers: { 'x-forwarded-for': '6.6.6.6' },
    });
    expect(noProxy.statusCode).toBe(200);
  });

  it('XFF forjado (primeiro item variando) não escapa do rate limit: 11ª → 429', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await login(p.app, {}, '10.0.0.1', {
        'x-forwarded-for': `198.51.100.${i}, 203.0.113.99`,
      });
      statuses.push(res.statusCode);
    }
    expect(statuses).toEqual([...Array(10).fill(400), 429]);
  });
});

describe('trustProxy desligado (dev/test, hops 0)', () => {
  it('ignora X-Forwarded-For: o IP gravado na sessão é o do socket', async () => {
    const res = await login(t.app, { password: cred.password }, '10.30.0.1', {
      'x-forwarded-for': '6.6.6.6',
    });
    expect(res.statusCode).toBe(200);
    const id = (res.json() as { id: string }).id;
    const [row] = await t.db.db.select().from(authSessions).where(eq(authSessions.id, id));
    expect(row?.ip).toBe('10.30.0.1');
  });
});
