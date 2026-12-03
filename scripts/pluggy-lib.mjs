// Utilitários compartilhados dos scripts do MeuPluggy (`pluggy:setup` e `pluggy:spike`).
// Nunca imprime Client ID, Secret ou API key; erros de rede não carregam headers.
import { existsSync, readFileSync } from 'node:fs';

export const ROOT = new URL('..', import.meta.url).pathname;
export const ENV_FILE = `${ROOT}.env.pluggy`;
const BASE = 'https://api.pluggy.ai';
const TIMEOUT_MS = 30_000;
const RETRIES = 3;

export function readEnvFile() {
  if (!existsSync(ENV_FILE)) return null;
  const out = {};
  for (const line of readFileSync(ENV_FILE, 'utf8').split('\n')) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export class PluggyError extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** fetch JSON com timeout e retry simples (rede, 429, 5xx). Só o status vai para a mensagem. */
async function request(method, path, { apiKey, body, query } = {}) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  let last = 'falha desconhecida';
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        method,
        headers: {
          accept: 'application/json',
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...(apiKey ? { 'X-API-KEY': apiKey } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 401 || res.status === 403 || (res.status === 400 && path === '/auth')) {
        throw new PluggyError(
          'Pluggy recusou o acesso: confira o Client ID e o Client Secret e rode `pnpm pluggy:setup` de novo.',
        );
      }
      if (res.status === 404) {
        throw new PluggyError(`Pluggy respondeu 404 em ${path}: confira o item ID.`);
      }
      if (res.status === 429 || res.status >= 500) {
        last = `HTTP ${res.status}`;
      } else if (!res.ok) {
        throw new PluggyError(`Pluggy respondeu HTTP ${res.status} em ${path}.`);
      } else {
        return await res.json();
      }
    } catch (e) {
      if (e instanceof PluggyError) throw e;
      last = e?.name === 'TimeoutError' ? 'tempo esgotado' : 'erro de rede';
    }
    if (attempt < RETRIES) await sleep(1000 * attempt);
  }
  throw new PluggyError(`Falha ao chamar ${path} (${last}) após ${RETRIES} tentativas.`);
}

export async function authenticate(clientId, clientSecret) {
  const r = await request('POST', '/auth', { body: { clientId, clientSecret } });
  if (!r?.apiKey) throw new PluggyError('Resposta de /auth sem apiKey.');
  return r.apiKey;
}

export const get = (apiKey, path, query) => request('GET', path, { apiKey, query });

/** Lista paginada (`page`/`totalPages`/`results`). */
export async function getAll(apiKey, path, query = {}) {
  const all = [];
  for (let page = 1; ; page++) {
    const r = await get(apiKey, path, { ...query, pageSize: 500, page });
    all.push(...(r.results ?? []));
    if (!r.totalPages || page >= r.totalPages) return all;
  }
}

/** Lista por cursor (`/v2/transactions`: `results` + `next` com `after=`), páginas de 500. */
export async function getAllByCursor(apiKey, path, query = {}) {
  const all = [];
  let after;
  for (let page = 0; page < 1000; page++) {
    const r = await get(apiKey, path, { ...query, after });
    all.push(...(r.results ?? []));
    if (!r.next) return all;
    after = new URLSearchParams(r.next.replace(/^\?/, '')).get('after') ?? undefined;
    if (!after) return all;
  }
  throw new PluggyError(`Paginação de ${path} não terminou.`);
}
