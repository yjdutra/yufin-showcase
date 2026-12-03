import { CycleStrategySchema, endpoints, type UpdateAccountBody } from '@yufin/contracts';
import { z } from 'zod';
import { defineTool, type ToolContext } from '../define-tool.ts';
import {
  AccountOutSchema,
  compactAccount,
  IdInput,
  OperationIdOut,
  reaisToCents,
} from './ledger-shared.ts';

export function registerAccountTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'list_accounts',
    {
      title: 'Listar contas e cartões',
      description:
        'Use para saber quais contas existem (conta corrente, cartões Nubank e a Caixinha, kind ' +
        'savings) e pegar o id de cada uma. Devolve tipo, nome, se é a principal, ciclo e ' +
        'vencimento do cartão, limite, saldo ancorado (cents + data; null sem OFX ou saldo ' +
        'informado), data do último lançamento e quantidade de lançamentos. Conta e cartão nascem ' +
        'sozinhos na primeira importação. Não altera nada.',
      inputSchema: z.object({}),
      outputSchema: z.object({ items: z.array(AccountOutSchema) }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (_args, api) => {
      const res = await api.call(endpoints.accountsList, {});
      return { items: res.items.map(compactAccount) };
    },
  );

  defineTool(
    ctx,
    'update_account',
    {
      title: 'Alterar conta ou cartão',
      description:
        'Use para renomear uma conta, marcar o cartão principal ou ajustar ciclo, vencimento e ' +
        'limite do cartão. Informe só os campos que mudam. Campos de cartão numa conta corrente ' +
        'dão erro. Devolve a conta atualizada e o operationId (desfaça com undo_operation).',
      inputSchema: z.object({
        accountId: IdInput('da conta (de list_accounts)'),
        name: z.string().trim().min(1).max(80).optional().describe('Novo nome (1–80 caracteres).'),
        isPrimary: z
          .literal(true)
          .optional()
          .describe('true torna esta a conta/cartão principal do seu tipo.'),
        cycleStrategy: CycleStrategySchema.optional().describe(
          'Só cartão. calendarMonth: a fatura cobre o mês civil anterior ao vencimento (caso do ' +
            'Yuri). dueMinusDays: fecha closingOffsetDays dias antes do vencimento.',
        ),
        dueDay: z.int().min(1).max(28).optional().describe('Só cartão: dia do vencimento (1–28).'),
        closingOffsetDays: z
          .int()
          .min(1)
          .max(20)
          .nullable()
          .optional()
          .describe('Só cartão com dueMinusDays: dias entre fechamento e vencimento (1–20).'),
        creditLimitReais: z
          .number()
          .nonnegative()
          .max(100_000_000)
          .nullable()
          .optional()
          .describe(
            'Só cartão: limite total em REAIS (ex.: 5000.50), convertido para centavos. null apaga.',
          ),
      }),
      outputSchema: z.object({ account: AccountOutSchema, operationId: OperationIdOut }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args, api) => {
      const { accountId, creditLimitReais, ...rest } = args;
      const body: UpdateAccountBody = { ...rest };
      if (creditLimitReais !== undefined) {
        body.creditLimitCents =
          creditLimitReais === null ? null : reaisToCents(creditLimitReais, 'creditLimitReais');
      }
      const res = await api.call(endpoints.accountsUpdate, { params: { id: accountId }, body });
      return { account: compactAccount(res.account), operationId: res.operationId };
    },
  );
}
