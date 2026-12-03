import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.ts';
import { loggerOptions, redactUrlForLog } from '../src/logger.ts';
import { resolveMcpNetworkPolicy } from '../src/mcp-wiring.ts';

const HASH = 'a'.repeat(64);
// PHC sintático (salt/hash de bytes fixos), não deriva de senha nenhuma.
const FAKE_PHC = `$argon2id$v=19$m=65536,t=3,p=1$${'A'.repeat(22)}$${'Q'.repeat(43)}`;
const SECRET_URL = 'postgres://yufin:senha-secreta@db.internal:5432/yufin';

describe('loadConfig', () => {
  it('produção sem DATABASE_URL nem MCP_TOKEN_SHA256 falha citando as chaves', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(ConfigError);
    try {
      loadConfig({ NODE_ENV: 'production' });
    } catch (err) {
      expect((err as Error).message).toMatch(/DATABASE_URL/);
      expect((err as Error).message).toMatch(/MCP_TOKEN_SHA256/);
    }
  });

  it('a mensagem de erro nunca ecoa valores (podem ser segredos)', () => {
    const run = () =>
      loadConfig({ NODE_ENV: 'production', DATABASE_URL: SECRET_URL, MCP_TOKEN_SHA256: 'segredo' });
    expect(run).toThrow(ConfigError);
    expect(() => run()).not.toThrow(/senha-secreta|segredo/);
  });

  it('produção completa → driver pg; string vazia conta como ausente', () => {
    const cfg = loadConfig({
      NODE_ENV: 'production',
      DATABASE_URL: SECRET_URL,
      MCP_TOKEN_SHA256: `${HASH.toUpperCase()}, ${'b'.repeat(64)}`,
      PUBLIC_ORIGIN: 'https://yufin.up.railway.app',
      WEB_PASSWORD_HASH: FAKE_PHC,
      TRUST_PROXY_HOPS: '1',
      ALLOWED_HOSTS: '',
    });
    expect(cfg.database).toEqual({ driver: 'pg', url: SECRET_URL });
    expect(cfg.mcpTokenHashes).toEqual([HASH, 'b'.repeat(64)]);
    expect(cfg.publicOrigin).toBe('https://yufin.up.railway.app');
    expect(cfg.allowedHosts).toEqual(['localhost', '127.0.0.1', '[::1]']);
  });

  it.each([
    ['3 hashes', { MCP_TOKEN_SHA256: [HASH, HASH, HASH].join(',') }],
    ['hash curto', { MCP_TOKEN_SHA256: 'abc' }],
    ['DATABASE_URL não postgres', { DATABASE_URL: 'mysql://x' }],
    ['PORT inválida', { PORT: '70000' }],
  ])('recusa: %s', (_label, env) => {
    expect(() => loadConfig(env)).toThrow(ConfigError);
  });

  it('dev: padrões seguros (127.0.0.1, PGlite, sem hash → /mcp 503); memory:// → em memória', () => {
    const cfg = loadConfig({});
    expect(cfg).toMatchObject({ env: 'development', host: '127.0.0.1', port: 3000 });
    expect(cfg.database).toMatchObject({ driver: 'pglite' });
    expect(cfg.mcpTokenHashes).toEqual([]);
    expect(loadConfig({ PGLITE_DIR: 'memory://' }).database).toEqual({
      driver: 'pglite',
      dir: null,
    });
    expect(loadConfig({ NODE_ENV: 'test' }).logLevel).toBe('silent');
  });
});

describe('loadConfig: produção e login web (Etapa 02)', () => {
  const PROD = {
    NODE_ENV: 'production',
    DATABASE_URL: SECRET_URL,
    MCP_TOKEN_SHA256: HASH,
    PUBLIC_ORIGIN: 'https://yufin.up.railway.app',
    WEB_PASSWORD_HASH: FAKE_PHC,
    TRUST_PROXY_HOPS: '1',
  };

  it('produção completa: webAuth com fingerprint, hops=1', () => {
    const cfg = loadConfig(PROD);
    expect(cfg.env).toBe('production');
    expect(cfg.trustProxyHops).toBe(1);
    expect(cfg.webAuth?.credentialFp).toMatch(/^[0-9a-f]{16}$/);
  });

  it.each(['PUBLIC_ORIGIN', 'WEB_PASSWORD_HASH', 'TRUST_PROXY_HOPS'])(
    'produção sem %s falha citando a chave',
    (key) => {
      const env = { ...PROD, [key]: undefined };
      expect(() => loadConfig(env)).toThrow(new RegExp(`- ${key}:`));
    },
  );

  it.each([
    ['http em produção', 'http://yufin.up.railway.app'],
    ['com caminho', 'https://yufin.up.railway.app/app'],
    ['com barra final', 'https://yufin.up.railway.app/'],
    ['com credencial', 'https://u:p@yufin.up.railway.app'],
    ['com query', 'https://yufin.up.railway.app?x=1'],
    ['outro esquema', 'ftp://yufin.up.railway.app'],
  ])('PUBLIC_ORIGIN recusada: %s', (_label, origin) => {
    expect(() => loadConfig({ ...PROD, PUBLIC_ORIGIN: origin })).toThrow(/PUBLIC_ORIGIN/);
  });

  it('dev aceita PUBLIC_ORIGIN http (LAN), mas não com caminho', () => {
    expect(loadConfig({ PUBLIC_ORIGIN: 'http://192.168.0.10:5173' }).publicOrigin).toBe(
      'http://192.168.0.10:5173',
    );
    expect(() => loadConfig({ PUBLIC_ORIGIN: 'http://192.168.0.10:5173/x' })).toThrow(ConfigError);
  });

  it.each([['development'], ['test'], [undefined]])(
    'guarda do Railway: RAILWAY_ENVIRONMENT_ID com NODE_ENV=%s falha',
    (nodeEnv) => {
      expect(() =>
        loadConfig({ ...PROD, NODE_ENV: nodeEnv, RAILWAY_ENVIRONMENT_ID: 'env-id' }),
      ).toThrow(/NODE_ENV/);
    },
  );

  it('guarda do Railway com NODE_ENV=production passa', () => {
    expect(loadConfig({ ...PROD, RAILWAY_ENVIRONMENT_ID: 'env-id' }).env).toBe('production');
  });

  it.each([
    [
      'PHC fraco (m baixo)',
      { WEB_PASSWORD_HASH: FAKE_PHC.replace('m=65536', 'm=1024') },
      /WEB_PASSWORD_HASH/,
    ],
    ['TRUST_PROXY_HOPS 4', { TRUST_PROXY_HOPS: '4' }, /TRUST_PROXY_HOPS/],
    ['APP_DB_PASSWORD não hex', { APP_DB_PASSWORD: 'Z'.repeat(64) }, /APP_DB_PASSWORD/],
  ])('recusa: %s', (_label, env, key) => {
    expect(() => loadConfig(env)).toThrow(key);
  });

  it('dev sem credenciais web: webAuth null (login responde 503), hops 0', () => {
    const cfg = loadConfig({});
    expect(cfg.webAuth).toBeNull();
    expect(cfg.trustProxyHops).toBe(0);
  });

  it('dev só com WEB_PASSWORD_HASH: login ligado; WEB_TOTP_SECRET antigo é ignorado', () => {
    expect(loadConfig({ WEB_PASSWORD_HASH: FAKE_PHC }).webAuth?.credentialFp).toMatch(
      /^[0-9a-f]{16}$/,
    );
    expect(
      loadConfig({ WEB_PASSWORD_HASH: FAKE_PHC, WEB_TOTP_SECRET: 'x' }).webAuth,
    ).not.toBeNull();
  });

  it('erro de config com hash inválido nunca ecoa o valor', () => {
    const bad = FAKE_PHC.replace('m=65536', 'm=1024');
    expect(() => loadConfig({ WEB_PASSWORD_HASH: bad })).toThrow(ConfigError);
    try {
      loadConfig({ WEB_PASSWORD_HASH: bad });
    } catch (err) {
      expect((err as Error).message).not.toContain('Q'.repeat(43));
    }
  });
});

describe('resolveMcpNetworkPolicy', () => {
  it('dev sem PUBLIC_ORIGIN: hosts locais e nenhuma Origin aceita', () => {
    expect(
      resolveMcpNetworkPolicy({
        allowedHosts: ['localhost', '127.0.0.1', '[::1]'],
        publicOrigin: undefined,
      }),
    ).toEqual({ allowedHosts: ['localhost', '127.0.0.1', '[::1]'], allowedOrigins: [] });
  });

  it('normaliza porta, IPv6 nu e maiúsculas; soma o host público sem duplicar', () => {
    expect(
      resolveMcpNetworkPolicy({
        allowedHosts: ['LocalHost:3000', '::1', '[::1]:3000', 'yufin.up.railway.app'],
        publicOrigin: 'https://yufin.up.railway.app',
      }),
    ).toEqual({
      allowedHosts: ['localhost', '[::1]', 'yufin.up.railway.app'],
      allowedOrigins: ['yufin.up.railway.app'],
    });
  });

  it.each([['a b'], [':3000']])('entrada inválida em ALLOWED_HOSTS lança: %s', (h) => {
    expect(() => resolveMcpNetworkPolicy({ allowedHosts: [h], publicOrigin: undefined })).toThrow(
      /ALLOWED_HOSTS/,
    );
  });

  it.each([['https://yufin.up.railway.app'], ['evil.example/x'], ['user@evil.example']])(
    'entrada com esquema, caminho ou credencial lança: %s',
    (h) => {
      expect(() => resolveMcpNetworkPolicy({ allowedHosts: [h], publicOrigin: undefined })).toThrow(
        /ALLOWED_HOSTS/,
      );
    },
  );
});

describe('log sem segredos', () => {
  it.each([
    ['/api/transactions?month=2026-09', '/api/transactions?month=2026-09'],
    ['/mcp?token=abc', '/mcp?[redacted]'],
    ['/MCP?token=abc', '/MCP?[redacted]'],
    ['/%61pi/x?token=abc', '/%61pi/x?[redacted]'],
    ['/qualquer', '/qualquer'],
  ])('redactUrlForLog(%s) = %s', (url, expected) => {
    expect(redactUrlForLog(url)).toBe(expected);
  });

  it('serializer de req usa a URL censurada e redact cobre authorization/cookie', () => {
    const opts = loggerOptions({ env: 'test', logLevel: 'info' }) as {
      serializers: { req: (r: unknown) => { url: string } };
      redact: { paths: string[] };
    };
    const out = opts.serializers.req({
      method: 'POST',
      url: '/mcp?access_token=segredo',
      host: 'localhost',
      ip: '127.0.0.1',
      socket: { remotePort: 1 },
    });
    expect(out.url).toBe('/mcp?[redacted]');
    expect(opts.redact.paths).toEqual(
      expect.arrayContaining(['req.headers.authorization', 'req.headers.cookie']),
    );
  });
});
