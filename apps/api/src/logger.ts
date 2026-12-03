import type { FastifyRequest, FastifyServerOptions } from 'fastify';
import type { Config } from './config.ts';

type LoggerOptions = Exclude<FastifyServerOptions['logger'], boolean | undefined>;

/**
 * URL para log: a query string só é mantida em `/api/*` (filtros úteis para depurar). Nas demais
 * rotas, inclusive `/mcp`, vira `?[redacted]`: um cliente mal configurado que mande o token na query
 * (o servidor ignora) não deixa o segredo no log.
 */
export function redactUrlForLog(url: string): string {
  const q = url.indexOf('?');
  if (q === -1) return url;
  const path = url.slice(0, q);
  return path.startsWith('/api/') ? url : `${path}?[redacted]`;
}

/**
 * Pino da Fastify. Nunca loga corpo de requisição; `authorization` e `cookie` são censurados caso
 * algum serializer passe a incluir headers; query string fora do `/api` é censurada
 * (`redactUrlForLog`). `pino-pretty` só em desenvolvimento (é devDependency).
 */
export function loggerOptions(config: Pick<Config, 'env' | 'logLevel'>): LoggerOptions {
  return {
    level: config.logLevel,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'headers.authorization',
        'headers.cookie',
        'res.headers["set-cookie"]',
      ],
      censor: '[redacted]',
    },
    serializers: {
      // Mesmo formato do serializer padrão da Fastify 5, só trocando a `url`.
      req: (req: FastifyRequest) => ({
        method: req.method,
        url: redactUrlForLog(req.url),
        host: req.host,
        remoteAddress: req.ip,
        remotePort: req.socket?.remotePort,
      }),
    },
    ...(config.env === 'development'
      ? {
          transport: {
            target: 'pino-pretty',
            options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' },
          },
        }
      : {}),
  };
}
