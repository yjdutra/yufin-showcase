import type { TransportRequest } from '../client.ts';

/** Caminho + query string (uso interno dos transportes). */
export function buildUrl(req: TransportRequest): string {
  const qs = req.query ? new URLSearchParams(req.query).toString() : '';
  return qs ? `${req.path}?${qs}` : req.path;
}

/** Corpo vazio → `undefined`; JSON → valor decodificado; outro texto → o próprio texto. */
export function decodeBody(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export function requestHeaders(hasBody: boolean): Record<string, string> {
  return hasBody
    ? { accept: 'application/json', 'content-type': 'application/json' }
    : { accept: 'application/json' };
}
