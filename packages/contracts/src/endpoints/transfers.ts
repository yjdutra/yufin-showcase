import { z } from 'zod';
import { defineEndpoint } from '../endpoint.ts';
import { IdSchema } from '../primitives.ts';
import { TransactionSchema } from './transactions.ts';

/**
 * Pareia dois lançamentos de contas diferentes e sinais opostos como uma transferência (ex.:
 * pagamento de fatura, Pix no crédito, cujo lado do cartão vem maior pelos juros embutidos). Os
 * valores não precisam ser iguais. Perna já pareada → 409 `TRANSFER_LINKED`.
 */
export const LinkTransferBodySchema = z.object({
  legIds: z
    .tuple([IdSchema, IdSchema])
    .refine(([a, b]) => a !== b, { message: 'As pernas precisam ser diferentes.' }),
});
export type LinkTransferBody = z.infer<typeof LinkTransferBodySchema>;

export const TransferResultSchema = z.object({
  transferId: IdSchema,
  legs: z.tuple([TransactionSchema, TransactionSchema]),
  operationId: IdSchema,
});
export type TransferResult = z.infer<typeof TransferResultSchema>;

export const transfersLink = defineEndpoint({
  id: 'transfers.link',
  method: 'POST',
  path: '/api/transfers',
  body: LinkTransferBodySchema,
  response: TransferResultSchema,
  auth: 'authenticated',
  summary: 'Pareia dois lançamentos como transferência (não contam como gasto nem receita).',
});

export const transfersUnlink = defineEndpoint({
  id: 'transfers.unlink',
  method: 'DELETE',
  path: '/api/transfers/:id',
  params: z.object({ id: IdSchema }),
  response: TransferResultSchema,
  auth: 'authenticated',
  summary: 'Desfaz o pareamento; as duas pernas voltam a lançamentos regulares.',
});
