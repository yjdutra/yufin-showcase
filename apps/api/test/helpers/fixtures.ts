import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hashMcpToken } from '@yufin/mcp';
import { hashPassword } from '../../src/auth/password.ts';

/** Par token/hash do MCP gerado na hora (nunca gravado em arquivo). */
export function newMcpCredential(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashMcpToken(token) };
}

export const FAKE_INDEX_HTML =
  '<!doctype html><html><body><div id="root">spa-de-teste</div></body></html>';

/** Build falso da web num diretório temporário: `index.html` e `assets/app-abc123.js`. */
export function createFakeWebDist(): { dir: string; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), 'yufin-webdist-'));
  writeFileSync(join(dir, 'index.html'), FAKE_INDEX_HTML);
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'app-abc123.js'), 'console.log("ok");');
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Credencial do login web gerada na hora (argon2 com os parâmetros mínimos: rápido em teste). */
export interface WebCredential {
  password: string;
  passwordHash: string;
  /** `WEB_PASSWORD_HASH`, para `createTestApp({ env })`. */
  env: { WEB_PASSWORD_HASH: string };
}

export async function newWebCredential(): Promise<WebCredential> {
  const password = randomBytes(18).toString('base64url');
  const passwordHash = await hashPassword(password, {
    memoryKiB: 19_456,
    passes: 2,
    parallelism: 1,
  });
  return { password, passwordHash, env: { WEB_PASSWORD_HASH: passwordHash } };
}

/**
 * Fixture **sintética** de extrato Nubank (`packages/domain/test/fixtures/nubank/`), a mesma dos
 * testes do domínio. Nunca use `docs/extratos` (dados reais) em teste.
 */
export function nubankFixture(name: string): string {
  return readFileSync(
    new URL(`../../../../packages/domain/test/fixtures/nubank/${name}`, import.meta.url),
    'utf8',
  );
}
