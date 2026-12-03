import { endpoints, RevokeSessionsResultSchema } from '@yufin/contracts';
import { z } from 'zod';
import { defineTool, type ToolContext } from '../define-tool.ts';

export function registerAuthTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'revoke_web_sessions',
    {
      title: 'Derrubar sessões web',
      description:
        'Use quando o Yuri perder o celular ou o navegador onde entrou no YuFin, ou houver ' +
        'suspeita de acesso indevido ao dashboard web. Encerra todas as sessões web ativas, sem ' +
        'exceção: o Yuri terá de entrar de novo com a senha. Não afeta o ' +
        'MCP (o token do Claude continua válido) e não altera dados financeiros. Não há desfazer: ' +
        'sessões encerradas não voltam. Devolve { revoked }, o número de sessões encerradas (0 se ' +
        'não havia nenhuma; repetir é seguro).',
      inputSchema: z.object({}),
      outputSchema: RevokeSessionsResultSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    // O MCP não tem sessão web própria: `others` seria recusado pela API (400).
    (_args, api) => api.call(endpoints.authRevokeSessions, { body: { scope: 'all' } }),
  );
}
