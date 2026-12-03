import { ApiError, type ApiErrorBody } from '@yufin/contracts';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

/** Códigos estáveis do formato único de erro (o MCP repassa ao Claude). */
export const ErrorCode = {
  VALIDATION: 'VALIDATION',
  BAD_REQUEST: 'BAD_REQUEST',
  NOT_FOUND: 'NOT_FOUND',
  METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_MEDIA_TYPE: 'UNSUPPORTED_MEDIA_TYPE',
  INTERNAL: 'INTERNAL',
} as const;

const CODE_BY_STATUS: Record<number, string> = {
  404: ErrorCode.NOT_FOUND,
  405: ErrorCode.METHOD_NOT_ALLOWED,
  413: ErrorCode.PAYLOAD_TOO_LARGE,
  415: ErrorCode.UNSUPPORTED_MEDIA_TYPE,
};

/** Fallback de 404 (SPA): devolve `true` se respondeu. */
export type NotFoundFallback = (req: FastifyRequest, reply: FastifyReply) => boolean;

function body(code: string, message: string, details?: unknown): ApiErrorBody {
  return { error: { code, message, ...(details === undefined ? {} : { details }) } };
}

/**
 * Formato único `{ error: { code, message, details? } }`:
 * - validação Zod → 400 `VALIDATION` (caminho + mensagem de cada issue, sem os valores);
 * - `ApiError` → seu status e código;
 * - erros 4xx da própria Fastify (JSON inválido, corpo grande, media type) → código por status;
 * - qualquer outro → 500 `INTERNAL`, sem stack nem SQL na resposta (só no log).
 * 404: fallback da SPA quando aplicável; senão JSON `NOT_FOUND`.
 */
export function registerErrorHandlers(
  app: FastifyInstance,
  options: { notFoundFallback?: NotFoundFallback | undefined } = {},
): void {
  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply.code(400).send(
        body(ErrorCode.VALIDATION, 'Entrada inválida.', {
          location: err.validationContext,
          issues: err.validation.map((issue) => ({
            path: issue.instancePath,
            message: issue.message,
          })),
        }),
      );
    }

    if (err instanceof ApiError) {
      if (err.status >= 500) req.log.error({ err }, 'erro de aplicação');
      // 429 TOO_MANY_ATTEMPTS: `Retry-After` igual a `details.retryAfterSeconds` (ADR 0010).
      const retryAfter = (err.details as { retryAfterSeconds?: unknown } | undefined)
        ?.retryAfterSeconds;
      if (err.status === 429 && typeof retryAfter === 'number') {
        reply.header('retry-after', String(retryAfter));
      }
      return reply.code(err.status).send(err.toBody());
    }

    const status = err.statusCode;
    if (typeof status === 'number' && status >= 400 && status < 500) {
      const code = CODE_BY_STATUS[status] ?? ErrorCode.BAD_REQUEST;
      const message = err.code?.startsWith('FST_') ? err.message : 'Requisição inválida.';
      return reply.code(status).send(body(code, message));
    }

    req.log.error({ err }, 'erro interno');
    return reply.code(500).send(body(ErrorCode.INTERNAL, 'Erro interno.'));
  });

  app.setNotFoundHandler((req, reply) => {
    if (options.notFoundFallback?.(req, reply)) return reply;
    return reply.code(404).send(body(ErrorCode.NOT_FOUND, 'Rota não encontrada.'));
  });
}
