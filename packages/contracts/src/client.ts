import type { z } from 'zod';
import type { AnyEndpoint, EndpointInput, EndpointOutput, HttpMethod } from './endpoint.ts';
import { ApiError, ApiErrorBody, ContractError, UNKNOWN_ERROR_CODE } from './errors.ts';

/** Requisição já resolvida: caminho interpolado, query serializada, corpo ainda não serializado. */
export interface TransportRequest {
  method: HttpMethod;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
}

/**
 * Resposta bruta. `body` é o JSON decodificado, `undefined` para corpo vazio ou o texto cru quando
 * não for JSON.
 */
export interface TransportResponse {
  status: number;
  body: unknown;
}

/** Meio de envio (fetch no browser, `app.inject` dentro da API, falso nos testes). */
export interface Transport {
  send(req: TransportRequest): Promise<TransportResponse>;
}

export interface ApiClient {
  /**
   * Chama o endpoint. Lança `ContractError` se a entrada ou a resposta de sucesso não baterem com
   * os schemas, e `ApiError` para status fora de 2xx. Erros de rede do transporte são propagados.
   */
  call<E extends AnyEndpoint>(endpoint: E, input: EndpointInput<E>): Promise<EndpointOutput<E>>;
}

type InputParts = { params?: unknown; query?: unknown; body?: unknown };
type Part = keyof InputParts;

const PARTS: readonly Part[] = ['params', 'query', 'body'];
const PATH_PARAM = /:([A-Za-z0-9_]+)/g;
const MAX_UNKNOWN_BODY_CHARS = 500;

export function createApiClient(transport: Transport): ApiClient {
  return {
    async call<E extends AnyEndpoint>(
      endpoint: E,
      input: EndpointInput<E>,
    ): Promise<EndpointOutput<E>> {
      const parts = (input ?? {}) as InputParts;
      validateInput(endpoint, parts);

      const req: TransportRequest = {
        method: endpoint.method,
        path: interpolatePath(endpoint, parts.params),
      };
      if (endpoint.query && parts.query !== undefined) {
        req.query = serializeQuery(endpoint.id, parts.query);
      }
      if (endpoint.body && parts.body !== undefined) {
        req.body = parts.body;
      }

      const res = await transport.send(req);

      if (res.status < 200 || res.status >= 300) {
        throw toApiError(res);
      }
      if (res.status === 204) {
        return undefined as EndpointOutput<E>;
      }

      const parsed = endpoint.response.safeParse(res.body);
      if (!parsed.success) {
        throw new ContractError(
          endpoint.id,
          'response',
          `Resposta de ${endpoint.id} fora do contrato`,
          parsed.error.issues,
        );
      }
      return parsed.data as EndpointOutput<E>;
    },
  };
}

/**
 * Valida cada parte declarada. O que é enviado é a entrada original (o servidor faz o parse com o
 * mesmo schema); a validação aqui só antecipa o erro.
 */
function validateInput(endpoint: AnyEndpoint, parts: InputParts): void {
  const issues: z.core.$ZodIssue[] = [];
  for (const part of PARTS) {
    const schema = endpoint[part];
    if (!schema) continue;
    const result = schema.safeParse(parts[part]);
    if (!result.success) {
      for (const issue of result.error.issues) {
        issues.push({ ...issue, path: [part, ...issue.path] });
      }
    }
  }
  if (issues.length > 0) {
    throw new ContractError(endpoint.id, 'request', `Entrada de ${endpoint.id} inválida`, issues);
  }
}

function interpolatePath(endpoint: AnyEndpoint, params: unknown): string {
  const record = isRecord(params) ? params : {};
  return endpoint.path.replace(PATH_PARAM, (_match, name: string) => {
    const value = toScalarString(record[name]);
    if (value === undefined) {
      throw new ContractError(
        endpoint.id,
        'request',
        `Parâmetro de rota ':${name}' ausente ou não escalar em ${endpoint.id}`,
      );
    }
    return encodeURIComponent(value);
  });
}

/** Chaves com `undefined`/`null` são omitidas. Só valores escalares são aceitos. */
function serializeQuery(endpointId: string, query: unknown): Record<string, string> {
  if (!isRecord(query)) {
    throw new ContractError(endpointId, 'request', `Query de ${endpointId} precisa ser um objeto`);
  }
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(query)) {
    if (raw === undefined || raw === null) continue;
    const value = toScalarString(raw);
    if (value === undefined) {
      throw new ContractError(
        endpointId,
        'request',
        `Query '${key}' de ${endpointId} não é escalar (string, number, bigint ou boolean)`,
      );
    }
    out[key] = value;
  }
  return out;
}

function toApiError(res: TransportResponse): ApiError {
  const parsed = ApiErrorBody.safeParse(res.body);
  if (parsed.success) {
    const { code, message, details } = parsed.data.error;
    return new ApiError(res.status, code, message, details);
  }
  return new ApiError(
    res.status,
    UNKNOWN_ERROR_CODE,
    `HTTP ${res.status} com corpo fora do formato de erro`,
    { body: truncate(res.body) },
  );
}

function toScalarString(value: unknown): string | undefined {
  switch (typeof value) {
    case 'string':
      return value;
    case 'number':
    case 'bigint':
    case 'boolean':
      return String(value);
    default:
      return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function truncate(body: unknown): unknown {
  if (typeof body === 'string' && body.length > MAX_UNKNOWN_BODY_CHARS) {
    return `${body.slice(0, MAX_UNKNOWN_BODY_CHARS)}…`;
  }
  return body;
}
