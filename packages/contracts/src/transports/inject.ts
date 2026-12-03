import type { Transport } from '../client.ts';
import type { HttpMethod } from '../endpoint.ts';
import { buildUrl, decodeBody, requestHeaders } from './http.ts';

export interface InjectRequest {
  method: HttpMethod;
  url: string;
  /** Corpo já serializado em JSON. */
  payload?: string;
  headers?: Record<string, string>;
}

/**
 * Formato mínimo compatível com `FastifyInstance.inject` (sem depender de fastify):
 * `injectTransport((r) => app.inject(r))`.
 */
export type InjectFn = (req: InjectRequest) => Promise<{ statusCode: number; body: string }>;

/** Transporte em processo via `app.inject` (MCP → API, testes). */
export function injectTransport(inject: InjectFn): Transport {
  return {
    async send(req) {
      const hasBody = req.body !== undefined;
      const res = await inject({
        method: req.method,
        url: buildUrl(req),
        headers: requestHeaders(hasBody),
        ...(hasBody ? { payload: JSON.stringify(req.body) } : {}),
      });
      return { status: res.statusCode, body: decodeBody(res.body) };
    },
  };
}
