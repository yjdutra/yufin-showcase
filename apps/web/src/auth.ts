import { queryOptions } from '@tanstack/react-query';
import {
  ApiError,
  AuthErrorCode,
  endpoints,
  type LoginBody,
  type SessionInfo,
  type SessionState,
} from '@yufin/contracts';
import { z } from 'zod';
import { api } from './api.ts';

// Sessão web (docs/ux/telas/shell.md). O cookie é HttpOnly: o cliente só conhece a sessão pelo
// `GET /api/auth/session`, nunca guarda token.

/** Chave da sessão no cache do TanStack Query (guard, header e login usam a mesma). */
export const sessionQueryKey = ['auth', 'session'] as const;

/**
 * Estado da sessão web. O guard usa `ensureQueryData` (cache de 5 min); foco na janela revalida.
 * `GET /api/auth/session` é público e responde 200 sempre: erro aqui é rede ou servidor.
 */
export const sessionQuery = queryOptions({
  queryKey: sessionQueryKey,
  queryFn: (): Promise<SessionState> => api.call(endpoints.authSession, {}),
  staleTime: 5 * 60_000,
  refetchOnWindowFocus: true,
  retry: 1,
});

export function login(body: LoginBody): Promise<SessionInfo> {
  return api.call(endpoints.authLogin, { body });
}

/** POST de logout. 401 conta como sucesso: a sessão já não valia (o endpoint é idempotente). */
export async function logout(): Promise<void> {
  try {
    await api.call(endpoints.authLogout, {});
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return;
    throw error;
  }
}

/**
 * 401 `UNAUTHENTICATED` de rota protegida: sessão expirou, foi revogada ou o cookie sumiu.
 * Só este código: o login responde 401 `INVALID_CREDENTIALS`, que não é sessão expirada.
 */
export function isUnauthenticated(error: unknown): boolean {
  return error instanceof ApiError && error.code === AuthErrorCode.UNAUTHENTICATED;
}

// Flag de módulo: várias queries recebendo 401 juntas geram uma única ida ao login.
let expiryHandled = false;

/** Marca o tratamento de sessão expirada. Devolve `false` se já estava em curso. */
export function claimSessionExpiry(): boolean {
  if (expiryHandled) return false;
  expiryHandled = true;
  return true;
}

/** Login com sucesso: a próxima expiração volta a ser tratada. */
export function resetSessionExpiry(): void {
  expiryHandled = false;
}

/** Motivo exibido no `/login` quando o usuário chega lá sem ter pedido. */
export type LoginReason = 'expirada' | 'saiu';

/** Search do `/login`: valor desconhecido é descartado sem erro; `redirect` é sanitizado no uso. */
export const LoginSearchSchema = z.object({
  redirect: z.string().optional().catch(undefined),
  motivo: z.enum(['expirada', 'saiu']).optional().catch(undefined),
});
export type LoginSearch = z.infer<typeof LoginSearchSchema>;

const REDIRECT_BASE = 'https://yufin.invalid';
// biome-ignore lint/suspicious/noControlCharactersInRegex: é exatamente o que precisa ser barrado.
const UNSAFE_CHARS = /[\u0000-\u001f\u007f\\]/;

/** Prefixos que não são telas da SPA (comparados sem diferenciar maiúsculas). */
const BLOCKED_PREFIXES = ['/login', '/api', '/mcp'] as const;

/** `//x` ou `/\x`: o navegador lê como URL relativa ao protocolo, isto é, outra origem. */
function isProtocolRelative(path: string): boolean {
  return path.startsWith('//') || path.startsWith('/\\');
}

function isBlockedPath(path: string): boolean {
  const lower = path.toLowerCase();
  return BLOCKED_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(`${prefix}/`));
}

/**
 * Destino depois do login: só caminho interno da SPA, `/` em qualquer dúvida. Barra `//` e `/\`
 * (o navegador trata como outra origem), caractere de controle, URL absoluta, o próprio `/login` e
 * `/api`/`/mcp` (não são telas). As checagens valem para o valor cru, para o caminho normalizado
 * pelo `URL` (dot-segments: `/x/..//evil` vira `//evil`) e para esse caminho decodificado
 * (`/%2F%2Fevil`), porque o router decodifica antes de navegar.
 */
export function safeRedirect(value: unknown): string {
  if (typeof value !== 'string' || value === '' || value.length > 512) return '/';
  if (UNSAFE_CHARS.test(value)) return '/';
  if (!value.startsWith('/') || isProtocolRelative(value)) return '/';
  let url: URL;
  try {
    url = new URL(value, REDIRECT_BASE);
  } catch {
    return '/';
  }
  if (url.origin !== REDIRECT_BASE) return '/';
  const { pathname } = url;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return '/';
  }
  for (const path of [pathname, decoded]) {
    if (!path.startsWith('/') || isProtocolRelative(path) || UNSAFE_CHARS.test(path)) return '/';
    if (isBlockedPath(path)) return '/';
  }
  return `${pathname}${url.search}${url.hash}`;
}

/** Vence o que acontecer primeiro: o teto absoluto (30 d) ou a inatividade (7 d). */
export function sessionEndsAt(session: SessionInfo): Date {
  return new Date(Math.min(Date.parse(session.expiresAt), Date.parse(session.idleExpiresAt)));
}

const TIME_ZONE = 'America/Sao_Paulo';
const civilDate = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE });
const dayMonth = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
});
const hourMinute = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
});

/** "07/10" ou, no mesmo dia civil em São Paulo, "hoje, 18:40". */
export function formatSessionEnd(end: Date, now: Date = new Date()): string {
  if (civilDate.format(end) === civilDate.format(now)) return `hoje, ${hourMinute.format(end)}`;
  return dayMonth.format(end);
}

declare module '@tanstack/react-query' {
  interface Register {
    queryMeta: { authRedirect?: boolean };
    mutationMeta: { authRedirect?: boolean };
  }
}
