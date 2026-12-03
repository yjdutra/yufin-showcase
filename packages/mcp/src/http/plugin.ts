import { hostHeaderValidation, originValidation } from '@modelcontextprotocol/fastify';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { type AuthInfo, createMcpHandler } from '@modelcontextprotocol/server';
import type { ApiClient } from '@yufin/contracts';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { createYufinMcp } from '../server.ts';
import type { McpCredentialVerifier } from './verify-credential.ts';

declare module 'fastify' {
  interface FastifyRequest {
    /** Preenchido no `/mcp` depois que o Bearer foi verificado. */
    mcpAuth?: AuthInfo;
  }
}

export interface YufinMcpPluginOptions {
  /** Verificador do Bearer. `null` (sem `MCP_TOKEN_SHA256`) → `/mcp` responde 503. */
  verify: McpCredentialVerifier | null;
  /** Hostnames aceitos no header `Host` (sem porta; IPv6 entre colchetes). */
  allowedHosts: string[];
  /** Hostnames aceitos no header `Origin`, quando presente (sem esquema nem porta). */
  allowedOrigins: string[];
  version: string;
  /**
   * Cria o `ApiClient` da requisição a partir da credencial já verificada. Na API:
   * `(auth) => createInternalApiClient(app, { channel: 'mcp', actor: auth.clientId })`.
   */
  makeApiClient: (auth: AuthInfo) => ApiClient;
}

/** Limite do corpo de `/mcp` (Fastify, adaptador Node e handler do SDK). */
export const MCP_MAX_BODY_BYTES = 4 * 1024 * 1024;

const WWW_AUTHENTICATE = 'Bearer realm="yufin"';

/**
 * Monta `GET|POST|DELETE /mcp` (Streamable HTTP, stateless). Ordem dos hooks de rota:
 * `Host` → `Origin` (403) → Bearer (503 sem hash, 401 inválido), tudo em `onRequest`, antes de
 * ler o corpo. Registre com o prefixo raiz (a rota já é `/mcp`).
 */
export const yufinMcpPlugin: FastifyPluginAsync<YufinMcpPluginOptions> = async (app, opts) => {
  const { verify, allowedHosts, allowedOrigins, version, makeApiClient } = opts;

  const handler = createMcpHandler(
    ({ authInfo }) => {
      // O hook de Bearer garante `authInfo`; sem ela nenhuma tool pode rodar.
      if (!authInfo) throw new Error('Requisição MCP sem credencial verificada.');
      return createYufinMcp({
        api: makeApiClient(authInfo),
        version,
        onUnexpectedError: (err, toolName) => {
          app.log.error({ err, tool: toolName }, 'mcp: erro inesperado em tool');
        },
      });
    },
    {
      legacy: 'stateless',
      maxRequestBodySize: MCP_MAX_BODY_BYTES,
      onerror: (err) => {
        app.log.error({ err }, 'mcp: erro no handler');
      },
    },
  );
  const node = toNodeHandler(handler, {
    maxRequestBodySize: MCP_MAX_BODY_BYTES,
    onerror: (err) => {
      app.log.error({ err }, 'mcp: erro no adaptador Node');
    },
  });

  app.addHook('onClose', async () => {
    await handler.close();
  });

  const bearer = async (req: FastifyRequest, reply: FastifyReply) => {
    if (verify === null) {
      return reply.code(503).send({
        error: {
          code: 'MCP_NOT_CONFIGURED',
          message:
            'O /mcp está desligado: defina MCP_TOKEN_SHA256 no servidor (gere com pnpm mcp:token).',
        },
      });
    }
    // Só o header conta; token em query string é ignorado.
    const auth = verify(req.headers.authorization);
    if (auth === null) {
      return unauthorized(reply);
    }
    req.mcpAuth = auth;
  };

  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    bodyLimit: MCP_MAX_BODY_BYTES,
    config: { auth: 'mcp' },
    onRequest: [hostHeaderValidation(allowedHosts), originValidation(allowedOrigins), bearer],
    handler: async (req, reply) => {
      const auth = req.mcpAuth;
      if (!auth) return unauthorized(reply);
      reply.hijack();
      await node(Object.assign(req.raw, { auth }), reply.raw, req.body);
    },
  });
};

function unauthorized(reply: FastifyReply): FastifyReply {
  return reply
    .code(401)
    .header('www-authenticate', WWW_AUTHENTICATE)
    .send({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Credencial ausente ou inválida: envie Authorization: Bearer <YUFIN_TOKEN>.',
      },
    });
}
