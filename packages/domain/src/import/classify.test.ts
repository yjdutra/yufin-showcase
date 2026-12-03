import { describe, expect, it } from 'vitest';
import { classifyNubankLine } from './classify.ts';
import type { StatementEntity } from './types.ts';

describe('classifyNubankLine', () => {
  it.each<[StatementEntity, string, string, string, string | undefined, boolean]>([
    ['credit_card', 'Pagamento recebido', 'invoice_payment', 'transfer', 'pagamento_fatura', false],
    [
      'credit_card',
      'Pix no Crédito - Fulano de Tal',
      'pix_credit',
      'transfer',
      'pix_credito',
      false,
    ],
    [
      'credit_card',
      'Pix no Crédito - Fulano - 2/3',
      'pix_credit',
      'transfer',
      'pix_credito',
      false,
    ],
    [
      'credit_card',
      'Limite convertido em saldo na sua conta do Nubank - 1/2',
      'credit_limit_conversion',
      'transfer',
      'limite_convertido',
      false,
    ],
    ['credit_card', 'IOF de "Servico Exemplo"', 'iof', 'regular', 'iof_internacional', false],
    ['credit_card', 'Estorno de "Loja" (Loja)', 'refund', 'regular', 'estorno', false],
    [
      'credit_card',
      'Parcelamento de Fatura (08/Outubro) - 6/6',
      'invoice_installment',
      'debt_movement',
      'parcelamento_fatura',
      false,
    ],
    ['credit_card', 'Padaria Exemplo', 'purchase', 'regular', undefined, false],
    ['credit_card', 'Loja - Parcela 1/1', 'purchase', 'regular', undefined, false],
    ['checking', 'Pagamento de fatura', 'invoice_payment', 'transfer', 'pagamento_fatura', false],
    [
      'checking',
      'Valor adicionado na conta por cartão de crédito - Valor adicionado para Pix no Crédito',
      'pix_credit_deposit',
      'transfer',
      'pix_credito',
      false,
    ],
    ['checking', 'Resgate RDB', 'reserve', 'transfer', 'reserva', false],
    ['checking', 'Crédito em conta', 'account_credit', 'regular', undefined, true],
    [
      'checking',
      'Transferência enviada pelo Pix - FULANO - •••.123.456-•• - BANCO',
      'pix_sent',
      'regular',
      undefined,
      false,
    ],
    [
      'checking',
      'Transferência recebida pelo Pix - FULANO - •••.123.456-•• - BANCO',
      'pix_received',
      'regular',
      undefined,
      false,
    ],
    [
      'checking',
      'Transferência Recebida - FULANO - •••.123.456-•• - BANCO',
      'transfer_received',
      'regular',
      undefined,
      false,
    ],
    ['checking', 'Algo Novo do Nubank', 'other', 'regular', undefined, false],
    ['checking', 'Aplicação RDB', 'reserve', 'transfer', 'reserva', false],
    ['checking', 'Dinheiro guardado', 'reserve', 'transfer', 'reserva', false],
    ['checking', 'Dinheiro resgatado', 'reserve', 'transfer', 'reserva', false],
    ['checking', 'Aplicação na Caixinha', 'reserve', 'transfer', 'reserva', false],
    ['checking', 'Resgate Caixinha', 'reserve', 'transfer', 'reserva', false],
    ['checking', 'Caixinha Reserva', 'reserve', 'transfer', 'reserva', false],
    [
      'checking',
      'Transferência enviada pelo Pix - CAIXINHA DA SILVA - •••.123.456-•• - BANCO',
      'pix_sent',
      'regular',
      undefined,
      false,
    ],
    // no cartão, "Caixinha…" é uma compra comum
    ['credit_card', 'Caixinha Bar', 'purchase', 'regular', undefined, false],
    ['credit_card', 'Dinheiro guardado', 'purchase', 'regular', undefined, false],
    // tipo fora da sua entidade não vira transferência
    ['checking', 'Pagamento recebido', 'other', 'regular', undefined, false],
    ['credit_card', 'Pagamento de fatura', 'purchase', 'regular', undefined, false],
    ['credit_card', 'Crédito em conta', 'purchase', 'regular', undefined, false],
  ])('%s · %s → %s/%s/%s', (entity, description, lineClass, kind, systemHint, needsReview) => {
    const c = classifyNubankLine({ entity, description });
    expect(c.lineClass).toBe(lineClass);
    expect(c.kind).toBe(kind);
    expect(c.systemHint).toBe(systemHint);
    expect(c.needsReview).toBe(needsReview);
  });

  it('aceita descrição já normalizada', () => {
    const c = classifyNubankLine({ entity: 'credit_card', description: 'Pagamento recebido' });
    expect(classifyNubankLine({ entity: 'credit_card', description: c.normalized })).toEqual(c);
  });
});
