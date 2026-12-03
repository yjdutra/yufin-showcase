import type { z } from 'zod';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** `public` entra na allowlist do auth-gate; `authenticated` exige caller (sessão ou interno). */
export type EndpointAuth = 'public' | 'authenticated';

export type SuccessStatus = 200 | 201 | 204;

/**
 * Schema de params/query: precisa produzir e aceitar um objeto (cada chave vira `:param` ou
 * item da query string).
 */
export type RecordSchema = z.ZodType<Record<string, unknown>, Record<string, unknown>>;

/**
 * Descrição declarativa de uma rota `/api`. É a fonte única para a rota Fastify (api), para o
 * client tipado (web, mcp) e para o OpenAPI.
 *
 * Regra: sem `transform` no schema de `response` (o type provider serializa via encode e o MCP
 * precisa do JSON Schema).
 */
export interface Endpoint<
  P extends RecordSchema | undefined = RecordSchema | undefined,
  Q extends RecordSchema | undefined = RecordSchema | undefined,
  B extends z.ZodType | undefined = z.ZodType | undefined,
  R extends z.ZodType = z.ZodType,
> {
  /** Identificador estável, `<grupo>.<nome>` (ex.: `system.status`). */
  id: string;
  method: HttpMethod;
  /** Caminho com segmentos `:param` (ex.: `/api/accounts/:id`). */
  path: `/api/${string}`;
  params?: P;
  query?: Q;
  body?: B;
  response: R;
  /** Status de sucesso da rota. Padrão 200. Com 204 o client devolve `undefined`. */
  successStatus?: SuccessStatus;
  auth: EndpointAuth;
  summary: string;
}

export type AnyEndpoint = Endpoint<
  RecordSchema | undefined,
  RecordSchema | undefined,
  z.ZodType | undefined,
  z.ZodType
>;

/** Identidade tipada: preserva literais (`id`, `method`, `path`) e os tipos exatos dos schemas. */
export function defineEndpoint<const E extends AnyEndpoint>(endpoint: E): E {
  return endpoint;
}

type ParamsInput<E> = E extends { params: infer P extends z.ZodType }
  ? { params: z.input<P> }
  : { params?: undefined };

type QueryInput<E> = E extends { query: infer Q extends z.ZodType }
  ? { query: z.input<Q> }
  : { query?: undefined };

type BodyInput<E> = E extends { body: infer B extends z.ZodType }
  ? { body: z.input<B> }
  : { body?: undefined };

type Simplify<T> = { [K in keyof T]: T[K] } & {};

/**
 * Entrada de `ApiClient.call`: `params`/`query`/`body` são obrigatórios quando o endpoint declara o
 * schema e ausentes quando não declara. Usa o tipo de *entrada* do schema (o servidor faz o parse).
 */
export type EndpointInput<E extends AnyEndpoint> = Simplify<
  ParamsInput<E> & QueryInput<E> & BodyInput<E>
>;

export type EndpointOutput<E extends AnyEndpoint> = z.output<E['response']>;
