import type { Transport } from '../client.ts';
import { buildUrl, decodeBody, requestHeaders } from './http.ts';

export interface FetchTransportOptions {
  /** Prefixo das URLs. Padrão `''` (mesma origem, uso no browser). */
  baseUrl?: string;
  /** Implementação de fetch (testes). Padrão `globalThis.fetch`. */
  fetch?: typeof fetch;
}

/** Transporte HTTP via fetch, com cookie de sessão (`credentials: 'same-origin'`) e JSON. */
export function fetchTransport(options: FetchTransportOptions = {}): Transport {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  // Chamada via arrow evita "Illegal invocation" ao guardar o fetch nativo fora de globalThis.
  const doFetch: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  return {
    async send(req) {
      const hasBody = req.body !== undefined;
      const res = await doFetch(`${baseUrl}${buildUrl(req)}`, {
        method: req.method,
        headers: requestHeaders(hasBody),
        credentials: 'same-origin',
        ...(hasBody ? { body: JSON.stringify(req.body) } : {}),
      });
      return { status: res.status, body: decodeBody(await res.text()) };
    },
  };
}
