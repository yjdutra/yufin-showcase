import type { RateLimitOptions } from '@fastify/rate-limit';
import type { AnyEndpoint, EndpointOutput } from '@yufin/contracts';
import type { FastifyInstance, FastifyReply, FastifyRequest, FastifySchema } from 'fastify';
import type { z } from 'zod';
import type { Caller } from '../caller.ts';

type Parsed<E, K extends 'params' | 'query' | 'body'> = E extends {
  [P in K]: infer S extends z.ZodType;
}
  ? z.output<S>
  : undefined;

/** Entrada já validada pelo Zod (tipos de saída dos schemas; query/params com coerção). */
export interface EndpointHandlerInput<E extends AnyEndpoint> {
  params: Parsed<E, 'params'>;
  query: Parsed<E, 'query'>;
  body: Parsed<E, 'body'>;
}

export interface EndpointContext {
  /** `null` só em rota `public`; nas autenticadas o auth-gate garante o caller. */
  caller: Caller | null;
  req: FastifyRequest;
  /** Para cabeçalhos e cookies; o corpo e o status saem do contrato. */
  reply: FastifyReply;
}

/** Opções de rota além do contrato (ex.: rate limit por rota; o plugin roda com `global: false`). */
export interface EndpointRouteOptions {
  config?: { rateLimit?: RateLimitOptions };
}

export type EndpointHandler<E extends AnyEndpoint> = (
  input: EndpointHandlerInput<E>,
  ctx: EndpointContext,
) => Promise<EndpointOutput<E>>;

/**
 * Registra a rota Fastify a partir do contrato: validação de entrada e serialização da resposta
 * pelo Zod (type provider), `config.auth` lido pelo auth-gate, schema exportado no OpenAPI.
 */
export function registerEndpoint<E extends AnyEndpoint>(
  app: FastifyInstance,
  endpoint: E,
  handler: EndpointHandler<E>,
  options: EndpointRouteOptions = {},
): void {
  const status = endpoint.successStatus ?? 200;
  const schema: FastifySchema & { operationId: string; summary: string; tags: string[] } = {
    operationId: endpoint.id,
    summary: endpoint.summary,
    tags: [endpoint.id.split('.')[0] ?? 'api'],
    response: { [status]: endpoint.response },
  };
  if (endpoint.params) schema.params = endpoint.params;
  if (endpoint.query) schema.querystring = endpoint.query;
  if (endpoint.body) schema.body = endpoint.body;

  app.route({
    method: endpoint.method,
    url: endpoint.path,
    schema,
    config: { ...options.config, auth: endpoint.auth, endpointId: endpoint.id },
    handler: async (req, reply) => {
      const input = {
        params: req.params,
        query: req.query,
        body: req.body,
      } as EndpointHandlerInput<E>;
      const output = await handler(input, { caller: req.caller, req, reply });
      reply.code(status);
      if (status === 204) return reply.send();
      return output;
    },
  });
}
