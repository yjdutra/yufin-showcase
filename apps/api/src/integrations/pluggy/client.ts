import type { SyncErrorCode } from '@yufin/contracts';
import { z } from 'zod';

/**
 * Client HTTP mínimo da API do Pluggy (MeuPluggy / Open Finance; ADR 0017).
 *
 * - Autentica em `POST /auth` (clientId + clientSecret → `apiKey`) e guarda a chave só em memória
 *   por pouco tempo; 401/403 com chave em cache força uma nova autenticação (uma vez).
 * - Timeout por requisição e novas tentativas em erro de rede, timeout, 429 e 5xx.
 * - `fetch`, `sleep` e relógio injetáveis (testes com fetch falso).
 * - Erros (`PluggyError`) levam só código estável, status HTTP e o caminho **modelo** (sem ids);
 *   nunca a chave, headers ou corpo da resposta. Nada aqui escreve log.
 * - Não força atualização do item (`PATCH /items/:id`): o MeuPluggy atualiza sozinho a cada 24 h.
 *
 * Os dados devolvidos são de terceiros (não confiáveis): validados só no formato mínimo, com os
 * demais campos preservados para o domínio (`packages/domain/src/sync`).
 */

export const PLUGGY_BASE_URL = 'https://api.pluggy.ai';
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRIES = 3;
/** A `apiKey` do Pluggy vale 2 h; renovamos bem antes. */
const API_KEY_TTL_MS = 60 * 60 * 1000;
const PAGE_SIZE = 500;
const MAX_PAGES = 200;

export type PluggyErrorCode =
  | typeof SyncErrorCode.PLUGGY_AUTH_FAILED
  | typeof SyncErrorCode.PLUGGY_CONSENT_REQUIRED
  | typeof SyncErrorCode.PLUGGY_UNAVAILABLE
  | typeof SyncErrorCode.PLUGGY_BAD_RESPONSE;

/** Falha ao falar com o Pluggy. A mensagem é fixa (português) e segura para log. */
export class PluggyError extends Error {
  override readonly name = 'PluggyError';
  readonly code: PluggyErrorCode;
  /** Status HTTP final, quando houve resposta. */
  readonly status: number | undefined;
  /** Caminho modelo (ex.: `/items/:id`), sem ids nem query. */
  readonly endpoint: string;

  constructor(code: PluggyErrorCode, endpoint: string, status?: number) {
    super(`${MESSAGES[code]} (${endpoint}${status === undefined ? '' : `, HTTP ${status}`})`);
    this.code = code;
    this.endpoint = endpoint;
    this.status = status;
  }
}

const MESSAGES: Record<PluggyErrorCode, string> = {
  PLUGGY_AUTH_FAILED: 'O Pluggy recusou as credenciais do servidor',
  PLUGGY_CONSENT_REQUIRED: 'A conexão com o banco precisa ser renovada no MeuPluggy',
  PLUGGY_UNAVAILABLE: 'O Pluggy não respondeu a tempo',
  PLUGGY_BAD_RESPONSE: 'Resposta inesperada do Pluggy',
};

// ---------------------------------------------------------------------------------------------
// Formatos (mínimos; `looseObject` preserva os demais campos)

const NumberSchema = z.number().finite();
const OptionalString = z.string().nullish();
const OptionalNumber = NumberSchema.nullish();

export const PluggyItemSchema = z.looseObject({
  id: z.string(),
  status: z.string(),
  executionStatus: OptionalString,
  lastUpdatedAt: OptionalString,
  consentExpiresAt: OptionalString,
  nextAutoSyncAt: OptionalString,
});
export type PluggyItem = z.infer<typeof PluggyItemSchema>;

export const PluggyAccountSchema = z.looseObject({
  id: z.string(),
  /** `BANK` (conta) ou `CREDIT` (cartão). */
  type: z.string(),
  subtype: OptionalString,
  name: OptionalString,
  /** Reais (float do Pluggy): converter para centavos no domínio/serviço. */
  balance: OptionalNumber,
  currencyCode: OptionalString,
  creditData: z
    .looseObject({
      creditLimit: OptionalNumber,
      availableCreditLimit: OptionalNumber,
      balanceCloseDate: OptionalString,
      balanceDueDate: OptionalString,
    })
    .nullish(),
});
export type PluggyAccount = z.infer<typeof PluggyAccountSchema>;

export const PluggyTransactionSchema = z.looseObject({
  id: z.string(),
  accountId: OptionalString,
  /** Instante ISO (o domínio converte para data civil em America/Sao_Paulo). */
  date: z.string(),
  description: z.string(),
  descriptionRaw: OptionalString,
  /** Reais (float). O sinal de domínio vem de `type`. */
  amount: NumberSchema,
  currencyCode: OptionalString,
  type: z.enum(['DEBIT', 'CREDIT']),
  status: OptionalString,
  operationType: OptionalString,
  creditCardMetadata: z
    .looseObject({
      installmentNumber: OptionalNumber,
      totalInstallments: OptionalNumber,
      billId: OptionalString,
      billPostDate: OptionalString,
      purchaseDate: OptionalString,
    })
    .nullish(),
});
export type PluggyTransaction = z.infer<typeof PluggyTransactionSchema>;

export const PluggyBillSchema = z.looseObject({
  id: z.string(),
  dueDate: z.string(),
  totalAmount: OptionalNumber,
  closeDate: OptionalString,
});
export type PluggyBill = z.infer<typeof PluggyBillSchema>;

export const PluggyInvestmentSchema = z.looseObject({
  id: z.string(),
  name: OptionalString,
  type: OptionalString,
  subtype: OptionalString,
  /** `ACTIVE`, `PENDING`, `TOTAL_WITHDRAWAL`… */
  status: OptionalString,
  balance: OptionalNumber,
  amount: OptionalNumber,
  /** Emissor: a Caixinha é da Nu Financeira; CDB de outro banco não entra no saldo. */
  issuer: OptionalString,
  issuerCNPJ: OptionalString,
});
export type PluggyInvestment = z.infer<typeof PluggyInvestmentSchema>;

const AuthResponseSchema = z.looseObject({ apiKey: z.string().min(1) });

const pageSchema = <T extends z.ZodType>(item: T) =>
  z.looseObject({
    results: z.array(item),
    page: z.int().nullish(),
    totalPages: z.int().nullish(),
  });

const cursorPageSchema = <T extends z.ZodType>(item: T) =>
  z.looseObject({ results: z.array(item), next: z.string().nullish() });

// ---------------------------------------------------------------------------------------------
// Client

export interface PluggyClientOptions {
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
  /** Tentativas por requisição (≥ 1). */
  retries?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Relógio (ms) para a validade da `apiKey`. */
  now?: () => number;
}

export interface ListTransactionsQuery {
  accountId: string;
  /** Data civil `YYYY-MM-DD`, inclusive. */
  dateFrom: string;
  dateTo: string;
}

export interface PluggyClient {
  getItem(itemId: string): Promise<PluggyItem>;
  listAccounts(itemId: string): Promise<PluggyAccount[]>;
  /** `/v2/transactions` por cursor (o `/transactions` v1 responde 410). */
  listTransactions(query: ListTransactionsQuery): Promise<PluggyTransaction[]>;
  listBills(accountId: string): Promise<PluggyBill[]>;
  listInvestments(itemId: string): Promise<PluggyInvestment[]>;
}

type Query = Record<string, string | number | undefined>;

interface RequestSpec {
  method: 'GET' | 'POST';
  /** Caminho real (pode ter id). */
  path: string;
  /** Caminho modelo, para erros. */
  endpoint: string;
  query?: Query;
  body?: unknown;
  auth: boolean;
}

export function createPluggyClient(options: PluggyClientOptions): PluggyClient {
  const doFetch = options.fetch ?? globalThis.fetch;
  const baseUrl = options.baseUrl ?? PLUGGY_BASE_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = Math.max(1, options.retries ?? DEFAULT_RETRIES);
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;

  let cachedKey: { value: string; expiresAt: number } | null = null;
  let pendingAuth: Promise<string> | null = null;

  async function authenticate(): Promise<string> {
    const res = await send({
      method: 'POST',
      path: '/auth',
      endpoint: '/auth',
      body: { clientId: options.clientId, clientSecret: options.clientSecret },
      auth: false,
    });
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new PluggyError('PLUGGY_AUTH_FAILED', '/auth', res.status);
    }
    const body = await readJson(res, '/auth');
    const parsed = AuthResponseSchema.safeParse(body);
    if (!parsed.success) throw new PluggyError('PLUGGY_BAD_RESPONSE', '/auth', res.status);
    cachedKey = { value: parsed.data.apiKey, expiresAt: now() + API_KEY_TTL_MS };
    return parsed.data.apiKey;
  }

  async function apiKey(): Promise<string> {
    if (cachedKey !== null && cachedKey.expiresAt > now()) return cachedKey.value;
    // Uma autenticação por vez (chamadas paralelas reaproveitam a mesma promessa).
    pendingAuth ??= authenticate().finally(() => {
      pendingAuth = null;
    });
    return pendingAuth;
  }

  /**
   * Uma requisição com timeout e novas tentativas (rede, timeout, 429, 5xx). Devolve a resposta
   * final (qualquer status ≠ 429/5xx); esgotadas as tentativas → `PLUGGY_UNAVAILABLE`.
   */
  async function send(spec: RequestSpec, key?: string): Promise<Response> {
    const url = new URL(spec.path, baseUrl);
    for (const [k, v] of Object.entries(spec.query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    let lastStatus: number | undefined;
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const res = await doFetch(url, {
          method: spec.method,
          headers: {
            accept: 'application/json',
            ...(spec.body === undefined ? {} : { 'content-type': 'application/json' }),
            ...(key === undefined ? {} : { 'X-API-KEY': key }),
          },
          ...(spec.body === undefined ? {} : { body: JSON.stringify(spec.body) }),
          signal: AbortSignal.timeout(timeoutMs),
          redirect: 'error',
        });
        if (res.status !== 429 && res.status < 500) return res;
        lastStatus = res.status;
        await discard(res);
      } catch {
        // Rede, timeout ou redirect: o erro original (pode citar a URL) é descartado.
        lastStatus = undefined;
      }
      if (attempt < retries) await sleep(1000 * attempt);
    }
    throw new PluggyError('PLUGGY_UNAVAILABLE', spec.endpoint, lastStatus);
  }

  /** GET autenticado; 401/403 com chave em cache → nova autenticação e mais uma tentativa. */
  async function getJson(spec: Omit<RequestSpec, 'method' | 'auth'>): Promise<unknown> {
    const full: RequestSpec = { ...spec, method: 'GET', auth: true };
    let res = await send(full, await apiKey());
    if (res.status === 401 || res.status === 403) {
      await discard(res);
      cachedKey = null;
      res = await send(full, await apiKey());
      if (res.status === 401 || res.status === 403) {
        await discard(res);
        throw new PluggyError('PLUGGY_AUTH_FAILED', spec.endpoint, res.status);
      }
    }
    if (res.status === 404 && spec.endpoint === '/items/:id') {
      // Item apagado ou consentimento revogado no MeuPluggy: o Yuri precisa reconectar.
      await discard(res);
      throw new PluggyError('PLUGGY_CONSENT_REQUIRED', spec.endpoint, res.status);
    }
    if (!res.ok) {
      await discard(res);
      throw new PluggyError('PLUGGY_BAD_RESPONSE', spec.endpoint, res.status);
    }
    return readJson(res, spec.endpoint);
  }

  async function getParsed<T extends z.ZodType>(
    spec: Omit<RequestSpec, 'method' | 'auth'>,
    schema: T,
  ): Promise<z.output<T>> {
    const parsed = schema.safeParse(await getJson(spec));
    if (!parsed.success) throw new PluggyError('PLUGGY_BAD_RESPONSE', spec.endpoint);
    return parsed.data;
  }

  /** Lista paginada (`page`/`totalPages`/`results`). */
  async function getAllPages<T extends z.ZodType>(
    path: string,
    query: Query,
    item: T,
  ): Promise<z.output<T>[]> {
    const schema = pageSchema(item);
    const all: z.output<T>[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = await getParsed(
        { path, endpoint: path, query: { ...query, pageSize: PAGE_SIZE, page } },
        schema,
      );
      all.push(...(r.results as z.output<T>[]));
      if (!r.totalPages || page >= r.totalPages) return all;
    }
    throw new PluggyError('PLUGGY_BAD_RESPONSE', path);
  }

  /**
   * Lista por cursor (`results` + `next` com `after=`). O `/v2/transactions` recusa `pageSize`
   * (HTTP 400 "property pageSize should not exist"): o tamanho da página é o do Pluggy.
   */
  async function getAllByCursor<T extends z.ZodType>(
    path: string,
    query: Query,
    item: T,
  ): Promise<z.output<T>[]> {
    const schema = cursorPageSchema(item);
    const all: z.output<T>[] = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const r = await getParsed({ path, endpoint: path, query: { ...query, after } }, schema);
      all.push(...(r.results as z.output<T>[]));
      if (!r.next) return all;
      const next = cursorFrom(r.next);
      if (next === undefined || next === after) return all;
      after = next;
    }
    throw new PluggyError('PLUGGY_BAD_RESPONSE', path);
  }

  return {
    getItem: (itemId) =>
      getParsed(
        { path: `/items/${encodeURIComponent(itemId)}`, endpoint: '/items/:id' },
        PluggyItemSchema,
      ),
    listAccounts: (itemId) => getAllPages('/accounts', { itemId }, PluggyAccountSchema),
    listTransactions: ({ accountId, dateFrom, dateTo }) =>
      getAllByCursor('/v2/transactions', { accountId, dateFrom, dateTo }, PluggyTransactionSchema),
    listBills: (accountId) => getAllPages('/bills', { accountId }, PluggyBillSchema),
    listInvestments: (itemId) => getAllPages('/investments', { itemId }, PluggyInvestmentSchema),
  };
}

/** `next` pode vir como query (`?after=…`) ou URL completa. */
function cursorFrom(next: string): string | undefined {
  const qs = next.includes('?') ? next.slice(next.indexOf('?') + 1) : next;
  return new URLSearchParams(qs).get('after') ?? undefined;
}

async function readJson(res: Response, endpoint: string): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    throw new PluggyError('PLUGGY_BAD_RESPONSE', endpoint, res.status);
  }
}

async function discard(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // corpo já consumido ou fechado
  }
}
