// Gera o par token/hash do MCP. O token aparece só nesta execução: nada é gravado em disco.
// Uso: pnpm mcp:token
import { randomBytes } from 'node:crypto';
import { hashMcpToken, MCP_TOKEN_PATTERN } from '../src/http/verify-credential.ts';

const token = randomBytes(32).toString('base64url');
if (!MCP_TOKEN_PATTERN.test(token)) {
  throw new Error('Token gerado fora do formato esperado (base64url, ≥ 43 caracteres).');
}
const hash = hashMcpToken(token);

const out = [
  '',
  'Par de credenciais do MCP gerado. O token não será mostrado de novo.',
  '',
  '1) Cliente (Claude Code):',
  '   - DEV: em .claude/settings.local.json (fora do git), dentro de "env": { "YUFIN_DEV_TOKEN": "<token>" }',
  '   - PRODUÇÃO: use `pnpm prod:setup mcp` (grava o hash no Railway e registra o `yufin` no Claude Code).',
  '',
  `TOKEN=${token}`,
  '',
  '2) Servidor: coloque o hash no .env da raiz (dev) ou na variável MCP_TOKEN_SHA256 do Railway (produção).',
  '   Para rotacionar sem downtime, use "<novo>,<antigo>" e remova o antigo depois.',
  '',
  `MCP_TOKEN_SHA256=${hash}`,
  '',
  'Reinicie a API e o Claude Code depois de gravar. Não cole o token em commits, docs ou chat.',
  '',
];
process.stdout.write(out.join('\n'));
