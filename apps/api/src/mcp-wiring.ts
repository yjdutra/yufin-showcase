import { isIPv4, isIPv6 } from 'node:net';
import { createMcpCredentialVerifier, yufinMcpPlugin } from '@yufin/mcp';
import type { FastifyInstance } from 'fastify';
import type { Config } from './config.ts';
import { createInternalApiClient } from './http/internal-caller.ts';
import { APP_VERSION } from './version.ts';

export interface McpNetworkPolicy {
  /** Hostnames aceitos no `Host` do `/mcp` (sem porta; IPv6 entre colchetes). */
  allowedHosts: string[];
  /** Hostnames aceitos no `Origin` do `/mcp`, quando o header vem. Vazio = qualquer `Origin` → 403. */
  allowedOrigins: string[];
}

/**
 * Política de Host/Origin do `/mcp`, derivada da configuração.
 *
 * - `allowedHosts` = `ALLOWED_HOSTS` (padrão localhost, 127.0.0.1, [::1]) + o hostname de
 *   `PUBLIC_ORIGIN`, se houver. Portas são descartadas (a checagem do SDK ignora porta).
 * - `allowedOrigins` = só o hostname de `PUBLIC_ORIGIN`; sem ele (dev), lista **vazia**. O Claude
 *   Code não envia `Origin`, e requisição sem `Origin` passa. Nenhuma página de navegador precisa
 *   falar com o `/mcp` (a SPA usa só o `/api`), então em dev qualquer `Origin`, inclusive
 *   `http://localhost:5173`, é recusado: isso fecha CSRF/DNS rebinding a partir de páginas locais.
 *   Em produção, aceitar a própria origem pública não abre nada além do que a SPA já pode fazer.
 *
 * Lança na montagem se algum host não for um hostname válido (configuração errada derruba o boot).
 */
export function resolveMcpNetworkPolicy(
  config: Pick<Config, 'allowedHosts' | 'publicOrigin'>,
): McpNetworkPolicy {
  const publicHost =
    config.publicOrigin === undefined ? undefined : new URL(config.publicOrigin).hostname;
  const hosts = config.allowedHosts.map(toHostname);
  if (publicHost !== undefined) hosts.push(publicHost);
  return {
    allowedHosts: [...new Set(hosts)],
    allowedOrigins: publicHost === undefined ? [] : [publicHost],
  };
}

/**
 * Monta o `/mcp` (ADR 0004/0008) na instância raiz. Sem `MCP_TOKEN_SHA256` o plugin responde 503.
 * O `ApiClient` de cada requisição é o caller interno com canal `mcp` e ator = `clientId` da
 * credencial já verificada: o canal nunca vem de header do cliente.
 *
 * Não precisa de ajuste no resto da app: o auth-gate só atua em rotas cujo padrão começa com `/api`
 * (o `/mcp` tem `config.auth = 'mcp'` e se autentica no plugin), e o fallback da SPA exclui `/mcp`.
 * Erros inesperados de tool vão para `app.log.error` dentro do próprio plugin.
 */
export async function registerMcp(
  app: FastifyInstance,
  config: Pick<Config, 'mcpTokenHashes' | 'allowedHosts' | 'publicOrigin'>,
): Promise<void> {
  const { allowedHosts, allowedOrigins } = resolveMcpNetworkPolicy(config);
  const verify =
    config.mcpTokenHashes.length > 0 ? createMcpCredentialVerifier(config.mcpTokenHashes) : null;
  if (verify === null) {
    app.log.warn('MCP_TOKEN_SHA256 não definido: /mcp responderá 503');
  }

  await app.register(yufinMcpPlugin, {
    verify,
    allowedHosts,
    allowedOrigins,
    version: APP_VERSION,
    makeApiClient: (auth) => createInternalApiClient(app, { channel: 'mcp', actor: auth.clientId }),
  });
}

/** Rótulo DNS: alfanumérico, hífen só no meio, 1 a 63 caracteres. */
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** Caracteres que denunciam URL, credencial ou lixo: esquema/caminho, query, fragmento, userinfo, espaço. */
const FORBIDDEN = /[\s/\\?#@%]/;
const PORT = /^\d{1,5}$/;

/**
 * Entrada de `ALLOWED_HOSTS` → hostname no formato que o SDK compara (`new URL('http://' + Host)`).
 *
 * Aceita só `hostname`, `hostname:porta`, IPv4, IPv4:porta, `[IPv6]`, `[IPv6]:porta` ou IPv6 sem
 * colchetes (normalizado para `[IPv6]` comprimido). A porta é validada e descartada. Qualquer outra
 * forma (esquema, caminho, query, fragmento, credencial, espaço, rótulo vazio) lança citando a
 * entrada: configuração errada derruba o boot em vez de virar um host inesperado.
 */
function toHostname(entry: string): string {
  const invalid = () =>
    new Error(
      `ALLOWED_HOSTS: "${entry}" não é um host válido ` +
        '(use hostname, hostname:porta, IPv4 ou [IPv6], sem esquema, caminho ou credencial).',
    );
  const raw = entry.trim().toLowerCase();
  if (raw === '' || FORBIDDEN.test(raw)) throw invalid();

  let host: string;
  let port: string | undefined;
  if (raw.startsWith('[')) {
    const m = /^\[([^\]]+)\](?::(.*))?$/.exec(raw);
    if (m === null || !isIPv6(m[1] as string)) throw invalid();
    host = `[${m[1]}]`;
    port = m[2];
  } else if (raw.indexOf(':') !== raw.lastIndexOf(':')) {
    if (!isIPv6(raw)) throw invalid();
    host = `[${raw}]`;
  } else {
    const [name, p] = raw.split(':') as [string, string | undefined];
    port = p;
    if (!isIPv4(name) && !isDnsName(name)) throw invalid();
    host = name;
  }
  if (port !== undefined && !(PORT.test(port) && Number(port) <= 65535)) throw invalid();

  // Canoniza como o SDK (IPv6 comprimido). Após a validação acima não deve falhar.
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    throw invalid();
  }
}

/**
 * Nome DNS: rótulos válidos, sem vazio, até 253 caracteres. O último rótulo não pode ser só dígitos,
 * senão o parser de URL o trataria como IPv4 abreviado (`1.2.3` → `1.2.0.3`).
 */
function isDnsName(name: string): boolean {
  if (name.length === 0 || name.length > 253) return false;
  const labels = name.split('.');
  if (!labels.every((label) => DNS_LABEL.test(label))) return false;
  return !/^\d+$/.test(labels[labels.length - 1] as string);
}
