import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import type { NotFoundFallback } from './error-handler.ts';

const IMMUTABLE = 'public, max-age=31536000, immutable';
const NO_CACHE = 'no-cache';

function isReserved(path: string): boolean {
  return ['/api', '/mcp'].some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/**
 * Serve o build da web (mesma origem da API, ADR 0002). Arquivos de `/assets/*` são imutáveis
 * (hash no nome); o resto é `no-cache`. Devolve o fallback de 404: GET com `Accept: text/html`
 * fora de `/api` e `/mcp` recebe `index.html`. Sem `webDist` (ou pasta inexistente) não registra
 * nada e devolve `undefined`.
 */
export async function registerSpa(
  app: FastifyInstance,
  webDist: string | undefined,
): Promise<NotFoundFallback | undefined> {
  if (webDist === undefined) {
    app.log.info('WEB_DIST não definido: SPA não será servida');
    return undefined;
  }
  if (!existsSync(join(webDist, 'index.html'))) {
    app.log.warn({ webDist }, 'WEB_DIST sem index.html: SPA não será servida');
    return undefined;
  }

  await app.register(fastifyStatic, {
    root: webDist,
    wildcard: false,
    cacheControl: false,
    setHeaders: (reply, path) => {
      const isAsset = path.startsWith(join(webDist, 'assets'));
      reply.header('cache-control', isAsset ? IMMUTABLE : NO_CACHE);
    },
  });

  return (req, reply) => {
    if (req.method !== 'GET') return false;
    const path = req.url.split('?', 1)[0] ?? '';
    if (isReserved(path)) return false;
    if (!req.headers.accept?.includes('text/html')) return false;
    reply.header('cache-control', NO_CACHE);
    void reply.sendFile('index.html');
    return true;
  };
}
