import {
  CivilDateSchema,
  endpoints,
  InvoiceDetailSchema,
  InvoiceListSchema,
} from '@yufin/contracts';
import { z } from 'zod';
import { defineTool, type ToolContext } from '../define-tool.ts';
import { IdInput } from './ledger-shared.ts';

export function registerInvoiceTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'list_invoices',
    {
      title: 'Listar faturas',
      description:
        'Use para ver as faturas do cartão (vencimento mais recente primeiro) e conferir totais ' +
        'após importar. Devolve vencimento, período, total e pago em centavos (positivo = ' +
        'devido), status (future, open, closed, paid), composição (compras, Pix no crédito, ' +
        'movimento de dívida, encargos, estornos; soma = total) e número de lançamentos. ' +
        'Não altera nada.',
      inputSchema: z.object({
        accountId: IdInput('do cartão; omita para todos os cartões').optional(),
        dueFrom: CivilDateSchema.optional().describe(
          'Vencimento a partir de (YYYY-MM-DD, inclusivo).',
        ),
        dueTo: CivilDateSchema.optional().describe('Vencimento até (YYYY-MM-DD, inclusivo).'),
      }),
      outputSchema: InvoiceListSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    (args, api) => api.call(endpoints.invoicesList, { query: args }),
  );

  defineTool(
    ctx,
    'get_invoice',
    {
      title: 'Ver uma fatura',
      description:
        'Use para detalhar uma fatura: os mesmos campos de list_invoices mais previousId e nextId ' +
        '(faturas vizinhas do mesmo cartão). Para os lançamentos, chame list_transactions com ' +
        'invoiceId. Não altera nada.',
      inputSchema: z.object({ invoiceId: IdInput('da fatura (de list_invoices)') }),
      outputSchema: InvoiceDetailSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    ({ invoiceId }, api) => api.call(endpoints.invoicesGet, { params: { id: invoiceId } }),
  );
}
