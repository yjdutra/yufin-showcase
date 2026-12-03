import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createMcpCredentialVerifier, hashMcpToken } from '../src/http/verify-credential.ts';

const newToken = () => randomBytes(32).toString('base64url');
const tokenA = newToken();
const tokenB = newToken();
const hashA = hashMcpToken(tokenA);
const hashB = hashMcpToken(tokenB);

describe('createMcpCredentialVerifier', () => {
  it('aceita qualquer um dos 2 hashes (rotação) e identifica o cliente pelo prefixo do hash', () => {
    const verify = createMcpCredentialVerifier([hashA, hashB.toUpperCase()]);
    expect(verify(`Bearer ${tokenA}`)).toEqual({
      token: '[redacted]',
      clientId: `claude-code#${hashA.slice(0, 8)}`,
      scopes: ['yufin:all'],
    });
    expect(verify(`bearer ${tokenB}`)?.clientId).toBe(`claude-code#${hashB.slice(0, 8)}`);
  });

  it.each([
    ['ausente', undefined],
    ['vazio', ''],
    ['token de outro par', `Bearer ${newToken()}`],
    ['sem esquema', tokenA],
    ['esquema Basic', `Basic ${tokenA}`],
    ['só o esquema', 'Bearer'],
    ['token curto', 'Bearer abc'],
    ['caracteres fora de base64url', `Bearer ${tokenA.slice(0, -1)}=`],
    ['dois tokens', `Bearer ${tokenA} ${tokenA}`],
    ['token gigante', `Bearer ${'a'.repeat(513)}`],
  ])('recusa credencial malformada ou errada: %s', (_label, header) => {
    const verify = createMcpCredentialVerifier([hashA]);
    expect(verify(header)).toBeNull();
  });

  it.each([
    ['nenhum hash', []],
    ['três hashes', [hashA, hashB, hashMcpToken(newToken())]],
    ['hash que não é hex de 64', ['abc']],
  ])('lança na criação com configuração inválida: %s', (_label, hashes) => {
    expect(() => createMcpCredentialVerifier(hashes)).toThrow();
  });
});
