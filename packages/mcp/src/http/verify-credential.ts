import { createHash, timingSafeEqual } from 'node:crypto';
import type { AuthInfo } from '@modelcontextprotocol/server';

/** Token do MCP: ≥ 32 bytes aleatórios em base64url (≥ 43 caracteres, sem padding). */
export const MCP_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43,512}$/;
/** Máximo de hashes aceitos ao mesmo tempo (atual + próximo, para rotação sem downtime). */
export const MAX_MCP_TOKEN_HASHES = 2;

const SHA256_HEX = /^[0-9a-f]{64}$/;
const BEARER = /^Bearer +(\S+)$/i;

export type McpCredentialVerifier = (authorization: string | undefined) => AuthInfo | null;

/** SHA-256 do token em hex minúsculo: o valor que vai em `MCP_TOKEN_SHA256`. */
export function hashMcpToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Ponto único de verificação de credencial do MCP (o `verifyMcpCredential` do plano). Trocar por
 * OAuth no futuro mexe só aqui e no plugin.
 *
 * Aceita apenas o valor do header `Authorization` no formato `Bearer <token>`. Compara o SHA-256
 * do token com **todos** os hashes em tempo constante. Nunca devolve nem loga o token.
 *
 * @param sha256Hex hashes configurados (1 ou 2, hex de 64 caracteres). Lança na criação se algum
 *   for inválido: configuração errada deve derrubar o boot, não abrir o `/mcp`.
 */
export function createMcpCredentialVerifier(sha256Hex: readonly string[]): McpCredentialVerifier {
  const normalized = sha256Hex.map((h) => h.trim().toLowerCase());
  if (normalized.length === 0 || normalized.length > MAX_MCP_TOKEN_HASHES) {
    throw new Error(
      `MCP_TOKEN_SHA256 deve ter 1 ou ${MAX_MCP_TOKEN_HASHES} hashes; sem hash, passe verify: null.`,
    );
  }
  normalized.forEach((h, i) => {
    if (!SHA256_HEX.test(h)) {
      throw new Error(
        `MCP_TOKEN_SHA256: o hash na posição ${i} não é SHA-256 em hex (64 caracteres).`,
      );
    }
  });
  const expected = normalized.map((h) => ({ hex: h, digest: Buffer.from(h, 'hex') }));

  return (authorization) => {
    if (typeof authorization !== 'string') return null;
    const match = BEARER.exec(authorization.trim());
    const token = match?.[1];
    if (!token || !MCP_TOKEN_PATTERN.test(token)) return null;

    const digest = createHash('sha256').update(token, 'utf8').digest();
    let matched: string | undefined;
    // Compara contra todos, sem sair cedo, para não vazar qual hash casou pelo tempo.
    for (const candidate of expected) {
      if (timingSafeEqual(digest, candidate.digest) && matched === undefined) {
        matched = candidate.hex;
      }
    }
    if (matched === undefined) return null;

    return {
      token: '[redacted]',
      clientId: `claude-code#${matched.slice(0, 8)}`,
      scopes: ['yufin:all'],
    };
  };
}
