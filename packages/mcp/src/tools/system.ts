import { endpoints, StatusSchema } from '@yufin/contracts';
import { z } from 'zod';
import { defineTool, type ToolContext } from '../define-tool.ts';

export function registerSystemTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'get_status',
    {
      title: 'Status do YuFin',
      description:
        'Use no início de uma sessão ou quando algo parecer errado, para confirmar que o YuFin ' +
        'responde. Devolve a versão do app, o estado do banco (driver, migrações aplicadas), o ' +
        'relógio do servidor (agora, data de hoje e fuso America/Sao_Paulo), o canal da chamada ' +
        '(deve ser "mcp") e dashboardUrl, o endereço do dashboard web para indicar ao Yuri ' +
        '(null quando não configurado, ex. dev local: então não cite link). Não altera nada.',
      inputSchema: z.object({}),
      outputSchema: StatusSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    (_args, api) => api.call(endpoints.status, {}),
  );
}
