import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { trustProxyFor } from '../src/app.ts';
import {
  DEV_COOKIE_NAME,
  hashSessionToken,
  isSessionTokenFormat,
  SECURE_COOKIE_NAME,
  sessionCookiePolicy,
} from '../src/auth/cookie.ts';
import { hasRequestBody, isJsonContentType, isOriginAllowed } from '../src/auth/csrf.ts';
import { encodePhc, hashPassword, parsePhc, verifyPassword } from '../src/auth/password.ts';
import { Semaphore, SemaphoreFullError } from '../src/auth/semaphore.ts';
import {
  credentialFingerprint,
  idleExpiresAt,
  isSessionValid,
  newSessionTimes,
  type SessionPolicyRow,
  shouldTouch,
} from '../src/auth/session-policy.ts';
import { blockDurationMs, LoginThrottle, throttleKeyFor } from '../src/auth/throttle.ts';
import { scramVerifier } from '../src/db/app-role.ts';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
/** Parâmetros mínimos aceitos (m=19 MiB, t=2): rápidos o bastante para teste. */
const FAST_ARGON2 = { memoryKiB: 19_456, passes: 2, parallelism: 1 } as const;

describe('PHC argon2id', () => {
  it('ida e volta: hash → parse → encode é idêntico e verifica só a senha certa', async () => {
    const phc = await hashPassword('correta horse battery', FAST_ARGON2);
    const parsed = parsePhc(phc);
    expect(parsed).not.toBeNull();
    expect(parsed).toMatchObject({ memoryKiB: 19_456, passes: 2, parallelism: 1 });
    expect(encodePhc(parsed as NonNullable<typeof parsed>)).toBe(phc);
    expect(
      await verifyPassword('correta horse battery', parsed as NonNullable<typeof parsed>),
    ).toBe(true);
    expect(
      await verifyPassword('correta horse batterY', parsed as NonNullable<typeof parsed>),
    ).toBe(false);
  });

  const salt = 'A'.repeat(22);
  const tag = 'Q'.repeat(43);
  it.each([
    ['argon2i', `$argon2i$v=19$m=65536,t=3,p=1$${salt}$${tag}`],
    ['versão 16', `$argon2id$v=16$m=65536,t=3,p=1$${salt}$${tag}`],
    ['parâmetros fora de ordem', `$argon2id$v=19$t=3,m=65536,p=1$${salt}$${tag}`],
    ['memória abaixo do mínimo', `$argon2id$v=19$m=19455,t=3,p=1$${salt}$${tag}`],
    ['1 passe', `$argon2id$v=19$m=65536,t=1,p=1$${salt}$${tag}`],
    ['p=0', `$argon2id$v=19$m=65536,t=3,p=0$${salt}$${tag}`],
    ['base64 com padding', `$argon2id$v=19$m=65536,t=3,p=1$${salt}==$${tag}`],
    ['base64 com bits soltos (B×43)', `$argon2id$v=19$m=65536,t=3,p=1$${salt}$${'B'.repeat(43)}`],
    ['salt curto', `$argon2id$v=19$m=65536,t=3,p=1$AAAA$${tag}`],
    ['hash curto', `$argon2id$v=19$m=65536,t=3,p=1$${salt}$AAAA`],
    ['espaço no fim', `$argon2id$v=19$m=65536,t=3,p=1$${salt}$${tag} `],
    ['vazio', ''],
  ])('parsePhc recusa: %s', (_label, value) => {
    expect(parsePhc(value)).toBeNull();
  });
});

describe('LoginThrottle (relógio falso)', () => {
  function setup() {
    let t = Date.parse('2026-10-01T12:00:00Z');
    const throttle = new LoginThrottle(() => new Date(t));
    return {
      throttle,
      advance: (ms: number) => {
        t += ms;
      },
    };
  }

  it.each([
    [1, 0],
    [4, 0],
    [5, MIN],
    [6, 2 * MIN],
    [7, 4 * MIN],
    [8, 8 * MIN],
    [9, 15 * MIN],
    [30, 15 * MIN],
    [1000, 15 * MIN],
  ])('blockDurationMs(%i falhas) = %i ms (teto 15 min)', (failures, ms) => {
    expect(blockDurationMs(failures)).toBe(ms);
  });

  it('4 falhas livres; a 5ª bloqueia 60 s; expira; a 6ª dobra; sucesso zera', () => {
    const { throttle, advance } = setup();
    for (let i = 0; i < 4; i++) throttle.fail('1.1.1.1');
    expect(throttle.check('1.1.1.1')).toEqual({ blocked: false });
    throttle.fail('1.1.1.1');
    expect(throttle.check('1.1.1.1')).toEqual({ blocked: true, retryAfterSeconds: 60 });
    expect(throttle.check('2.2.2.2')).toEqual({ blocked: false });
    advance(59_500);
    expect(throttle.check('1.1.1.1')).toMatchObject({ blocked: true, retryAfterSeconds: 1 });
    advance(500);
    expect(throttle.check('1.1.1.1')).toEqual({ blocked: false });
    throttle.fail('1.1.1.1');
    expect(throttle.check('1.1.1.1')).toMatchObject({ retryAfterSeconds: 120 });
    throttle.succeed('1.1.1.1');
    expect(throttle.check('1.1.1.1')).toEqual({ blocked: false });
    throttle.fail('1.1.1.1');
    expect(throttle.check('1.1.1.1')).toEqual({ blocked: false });
  });

  it('teto: depois de muitas falhas o bloqueio nunca passa de 15 min', () => {
    const { throttle, advance } = setup();
    for (let i = 0; i < 40; i++) {
      throttle.fail('9.9.9.9');
      const state = throttle.check('9.9.9.9');
      if (state.blocked) expect(state.retryAfterSeconds).toBeLessThanOrEqual(15 * 60);
      advance(16 * MIN);
    }
    expect(throttle.check('9.9.9.9')).toEqual({ blocked: false });
    throttle.fail('9.9.9.9');
    expect(throttle.check('9.9.9.9')).toEqual({ blocked: true, retryAfterSeconds: 15 * 60 });
  });

  it('IP sem falha há 24 h é esquecido (contagem recomeça)', () => {
    const { throttle, advance } = setup();
    for (let i = 0; i < 5; i++) throttle.fail('3.3.3.3');
    advance(DAY);
    throttle.fail('3.3.3.3');
    expect(throttle.check('3.3.3.3')).toEqual({ blocked: false });
  });

  it('sem bloqueio global: muitas falhas de IPs variados não afetam um IP limpo', () => {
    const { throttle } = setup();
    for (let i = 0; i < 500; i++) throttle.fail(`10.0.${i >> 8}.${i & 255}`);
    expect(throttle.check('8.8.8.8')).toEqual({ blocked: false });
  });

  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['::FFFF:203.0.113.7', '203.0.113.7'],
    ['::ffff:cb00:7107', '203.0.113.7'],
    ['0:0:0:0:0:ffff:203.0.113.7', '203.0.113.7'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:0DB8:0001:0002:ffff:ffff:ffff:ffff', '2001:db8:1:2::/64'],
    ['2001:db8:1:2::', '2001:db8:1:2::/64'],
    ['2001:db8::1', '2001:db8:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
    ['64:ff9b::203.0.113.7', '64:ff9b:0:0::/64'],
  ])('G1-B2(c): throttleKeyFor(%s) = %s', (ip, key) => {
    expect(throttleKeyFor(ip)).toBe(key);
  });

  it('G1-B2(c): IPv6 do mesmo /64 dividem a contagem; outro /64 não', () => {
    const { throttle } = setup();
    for (let i = 1; i <= 5; i++) throttle.fail(`2001:db8:a:b::${i.toString(16)}`);
    expect(throttle.check('2001:db8:a:b:dead:beef:0:1')).toMatchObject({
      blocked: true,
      retryAfterSeconds: 60,
    });
    expect(throttle.check('2001:db8:a:c::1')).toEqual({ blocked: false });
    // Sucesso de qualquer endereço do /64 zera o grupo.
    throttle.succeed('2001:db8:a:b::99');
    expect(throttle.check('2001:db8:a:b::1')).toEqual({ blocked: false });
  });

  it('G1-B2(c): IPv4 mapeado em IPv6 conta como o próprio IPv4', () => {
    const { throttle } = setup();
    for (let i = 0; i < 3; i++) throttle.fail('198.51.100.4');
    for (let i = 0; i < 2; i++) throttle.fail('::ffff:198.51.100.4');
    expect(throttle.check('198.51.100.4')).toMatchObject({ blocked: true });
    expect(throttle.check('::ffff:198.51.100.4')).toMatchObject({ blocked: true });
    expect(throttle.check('198.51.100.5')).toEqual({ blocked: false });
  });
});

describe('Semaphore do argon2', () => {
  it('2 rodando + 4 na fila; o 7º é recusado na hora; a fila anda', async () => {
    const sem = new Semaphore(2, 4);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started: number[] = [];
    const jobs = Array.from({ length: 6 }, (_, i) =>
      sem.run(async () => {
        started.push(i);
        await gate;
      }),
    );
    expect(started).toEqual([0, 1]);
    await expect(sem.run(async () => 'x')).rejects.toBeInstanceOf(SemaphoreFullError);
    release();
    await Promise.all(jobs);
    expect(started).toEqual([0, 1, 2, 3, 4, 5]);
    await expect(sem.run(async () => 'ok')).resolves.toBe('ok');
  });
});

describe('política de sessão', () => {
  const created = new Date('2026-10-01T12:00:00Z');
  const fp = credentialFingerprint('$argon2id$x');
  const base: SessionPolicyRow = { credentialFp: fp, ...newSessionTimes(created), revokedAt: null };
  const at = (ms: number) => new Date(created.getTime() + ms);

  it('sessão nova: expira em 30 d e idle em 7 d', () => {
    expect(base.expiresAt.getTime() - created.getTime()).toBe(30 * DAY);
    expect(idleExpiresAt(base).getTime() - created.getTime()).toBe(7 * DAY);
  });

  it.each<[string, Partial<SessionPolicyRow>, number, boolean]>([
    ['nova', {}, 0, true],
    ['6 d 23 h sem uso', {}, 7 * DAY - 1, true],
    ['7 d sem uso', {}, 7 * DAY, false],
    ['usada há 1 d, no dia 29', { lastSeenAt: at(28 * DAY) }, 29 * DAY, true],
    [
      'usada há 1 min, no dia 30 (teto absoluto)',
      { lastSeenAt: at(30 * DAY - MIN) },
      30 * DAY,
      false,
    ],
    ['revogada', { revokedAt: at(1) }, MIN, false],
    ['fingerprint de outra credencial', { credentialFp: 'x'.repeat(16) }, MIN, false],
  ])('%s → %s', (_label, patch, offset, valid) => {
    expect(isSessionValid({ ...base, ...patch }, at(offset), fp)).toBe(valid);
  });

  it('idleExpiresAt nunca passa do teto absoluto', () => {
    expect(idleExpiresAt({ lastSeenAt: at(28 * DAY), expiresAt: base.expiresAt })).toEqual(
      base.expiresAt,
    );
  });

  it('touch no máximo a cada 5 min', () => {
    expect(shouldTouch(base, at(5 * MIN - 1))).toBe(false);
    expect(shouldTouch(base, at(5 * MIN))).toBe(true);
  });

  it('fingerprint muda ao trocar o hash da senha; estável para o mesmo hash; 16 hex', () => {
    expect(fp).toMatch(/^[0-9a-f]{16}$/);
    expect(credentialFingerprint('$argon2id$x')).toBe(fp);
    expect(credentialFingerprint('$argon2id$y')).not.toBe(fp);
  });
});

describe('cookie e CSRF (funções puras)', () => {
  it('https → __Host- com Secure; http/dev → sem Secure; sempre HttpOnly, Strict, Path=/, 30 d', () => {
    expect(sessionCookiePolicy('https://yufin.up.railway.app')).toEqual({
      name: SECURE_COOKIE_NAME,
      options: { path: '/', httpOnly: true, sameSite: 'strict', secure: true, maxAge: 2_592_000 },
    });
    expect(sessionCookiePolicy(undefined)).toMatchObject({
      name: DEV_COOKIE_NAME,
      options: { secure: false, httpOnly: true, sameSite: 'strict' },
    });
    expect(sessionCookiePolicy('http://192.168.0.10:5173').options.secure).toBe(false);
  });

  it('token: só o formato emitido; banco recebe sha256', () => {
    expect(isSessionTokenFormat('a'.repeat(43))).toBe(true);
    expect(isSessionTokenFormat('a'.repeat(42))).toBe(false);
    expect(isSessionTokenFormat(`${'a'.repeat(42)}=`)).toBe(false);
    expect(hashSessionToken('x')).toBe(createHash('sha256').update('x').digest('hex'));
  });

  it.each<[string | undefined, string | undefined, string | undefined, boolean]>([
    ['https://yufin.app', 'yufin.app', 'https://yufin.app', true],
    ['https://yufin.app/', 'yufin.app', 'https://yufin.app', false],
    ['http://yufin.app', 'yufin.app', 'https://yufin.app', false],
    ['https://evil.example', 'yufin.app', 'https://yufin.app', false],
    [undefined, 'yufin.app', 'https://yufin.app', false],
    ['null', 'yufin.app', 'https://yufin.app', false],
    ['http://192.168.0.10:5173', '192.168.0.10:5173', undefined, true],
    ['http://192.168.0.10:5173', '127.0.0.1:3000', undefined, false],
    ['http://192.168.0.10:5173/x', '192.168.0.10:5173', undefined, false],
    ['lixo', '192.168.0.10:5173', undefined, false],
  ])('isOriginAllowed(%s, host %s, PUBLIC_ORIGIN %s) = %s', (origin, host, pub, ok) => {
    expect(isOriginAllowed(origin, host, pub)).toBe(ok);
  });

  it('corpo e media type', () => {
    expect(hasRequestBody({})).toBe(false);
    expect(hasRequestBody({ 'content-length': '0' })).toBe(false);
    expect(hasRequestBody({ 'content-length': '2' })).toBe(true);
    expect(hasRequestBody({ 'transfer-encoding': 'chunked' })).toBe(true);
    expect(isJsonContentType('application/json; charset=utf-8')).toBe(true);
    expect(isJsonContentType('text/plain')).toBe(false);
    expect(isJsonContentType('application/json-patch+json')).toBe(false);
    expect(isJsonContentType(undefined)).toBe(false);
  });
});

describe('trustProxyFor', () => {
  it('0 → não confia em XFF; 1 → só o último salto (edge do Railway)', () => {
    expect(trustProxyFor(0)).toBe(false);
    const one = trustProxyFor(1);
    expect(one).not.toBe(false);
    if (one === false) return;
    expect(one('10.0.0.1', 0)).toBe(true);
    expect(one('6.6.6.6', 1)).toBe(false);
    const two = trustProxyFor(2);
    if (two === false) throw new Error('esperava função');
    expect([two('a', 0), two('b', 1), two('c', 2)]).toEqual([true, true, false]);
  });
});

describe('scramVerifier', () => {
  // RFC 7677 §3: usuário "user", senha "pencil", salt e iterações abaixo.
  const salt = Buffer.from('W22ZaJ0SNY7soEsUEjb6gQ==', 'base64');
  const verifier = scramVerifier('pencil', salt);

  it('vetor fixo (pencil + salt da RFC 7677)', () => {
    expect(verifier).toBe(
      'SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=',
    );
  });

  it('StoredKey/ServerKey reproduzem a troca da RFC 7677 (ServerSignature e ClientProof)', () => {
    const [, keys] = verifier.split('$4096:')[1]?.split('$') ?? [];
    const [stored64, server64] = (keys ?? '').split(':');
    const stored = Buffer.from(stored64 ?? '', 'base64');
    const server = Buffer.from(server64 ?? '', 'base64');
    const nonce = 'rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0';
    const authMessage = `n=user,r=rOprNGfwEbeRWgbNEkqO,r=${nonce},s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096,c=biws,r=${nonce}`;
    expect(createHmac('sha256', server).update(authMessage).digest('base64')).toBe(
      '6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4=',
    );
    const proof = Buffer.from('dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ=', 'base64');
    const clientSignature = createHmac('sha256', stored).update(authMessage).digest();
    const clientKey = Buffer.from(proof.map((b, i) => b ^ (clientSignature[i] ?? 0)));
    expect(createHash('sha256').update(clientKey).digest().equals(stored)).toBe(true);
  });

  it('salt aleatório por padrão; saída sem caractere que quebre literal SQL', () => {
    const a = scramVerifier('a'.repeat(64));
    expect(a).not.toBe(scramVerifier('a'.repeat(64)));
    expect(a).toMatch(/^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
  });
});
