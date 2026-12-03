import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_DESCRIPTION_KEY,
  foldText,
  normalizeDescription,
  splitInstallmentSuffix,
} from './normalize.ts';

const n = (s: string) => normalizeDescription(s);

describe('splitInstallmentSuffix', () => {
  it.each([
    ['Loja X - Parcela 2/10', 'Loja X', 2, 10],
    ['Loja X - parcela 12/12', 'Loja X', 12, 12],
    ['Loja X - 3/4', 'Loja X', 3, 4],
    ['Pix no Crédito - Fulano - 1/2', 'Pix no Crédito - Fulano', 1, 2],
    ['Parcelamento de Fatura (08/Outubro) - 6/6', 'Parcelamento de Fatura (08/Outubro)', 6, 6],
    ['Parcela única - 1/1', 'Parcela única', 1, 1],
  ])('%s → base "%s", %d/%d', (text, base, k, total) => {
    expect(splitInstallmentSuffix(text)).toEqual({
      base,
      installment: { number: k, count: total },
    });
  });

  it.each([
    ['0/3 não é parcela', 'Loja - 0/3'],
    ['4/3 não é parcela', 'Loja - 4/3'],
    ['sem " - "', 'Loja 2/3'],
    ['3 dígitos', 'Loja - 100/200'],
    ['data no meio', 'Parcelamento (08/12) X'],
    ['só o sufixo', '- 1/2'],
  ])('%s', (_l, text) => {
    expect(splitInstallmentSuffix(text)).toEqual({ base: text.trim() });
  });
});

describe('normalizeDescription: compras', () => {
  it.each([
    ['Padaria Exemplo', 'PADARIA EXEMPLO', undefined],
    ['  Café   Ação  ', 'CAFE ACAO', undefined],
    ['Pg *Cafe Exemplo - Parcela 1/12', 'CAFE EXEMPLO', undefined],
    ['Mp *Loja Fulano 12345', 'LOJA FULANO', undefined],
    ['Dl*Google Exemplo', 'GOOGLE EXEMPLO', undefined],
    ['Dl *Google Exemplo', 'GOOGLE EXEMPLO', undefined],
    ['Ebn *Jogo Exemplo', 'JOGO EXEMPLO', undefined],
    ['Ifd*Lanchonete Fulano', 'IFOOD LANCHONETE FULANO', 'IFOOD'],
    ['99food *Restaurante Exemplo', '99FOOD RESTAURANTE EXEMPLO', '99FOOD'],
    ['Mercadolivre*2produtos', 'MERCADOLIVRE 2PRODUTOS', 'MERCADOLIVRE'],
    ['Shopee*Loja Fulano - Parcela 2/2', 'SHOPEE LOJA FULANO', 'SHOPEE'],
    ['Amazonmktplc*Loja', 'AMAZON LOJA', 'AMAZON'],
    ['Assinatura Exemplo -', 'ASSINATURA EXEMPLO', undefined],
    ['12345678Fulano de Tal', 'FULANO DE TAL', undefined],
    ['Loja 12.345.678 Fulano', 'LOJA FULANO', undefined],
    ['Pedido AB1234C Loja', 'PEDIDO LOJA', undefined],
    ['Loja•Exemplo', 'LOJA EXEMPLO', undefined],
    ['123456', '123456', undefined],
    ['***', EMPTY_DESCRIPTION_KEY, undefined],
    ['12.345.678/0001-90', '12 345 678 0001 90', undefined],
    ['12.345.67812.345.678/0001-90', '12 345 345 678 0001 90', undefined], // contraexemplo do fast-check
    ['', EMPTY_DESCRIPTION_KEY, undefined],
  ])('"%s" → %s', (raw, key, platform) => {
    const r = n(raw);
    expect(r.key).toBe(key);
    expect(r.kind).toBe('generic');
    expect(r.platform).toBe(platform);
  });

  it('parcela vai para installment e sai da chave', () => {
    expect(n('Loja Parcelada Exemplo - Parcela 3/10')).toEqual({
      key: 'LOJA PARCELADA EXEMPLO',
      kind: 'generic',
      installment: { number: 3, count: 10 },
    });
  });
});

describe('normalizeDescription: linhas de sistema', () => {
  it.each([
    ['Pagamento recebido', 'card_payment', 'PAGAMENTO RECEBIDO'],
    ['Pagamento de fatura', 'invoice_payment', 'PAGAMENTO DE FATURA'],
    ['Crédito em conta', 'account_credit', 'CREDITO EM CONTA'],
    ['Resgate RDB', 'reserve_redemption', 'RESGATE RDB'],
    [
      'Limite convertido em saldo na sua conta do Nubank',
      'credit_limit_conversion',
      'LIMITE CONVERTIDO EM SALDO',
    ],
    [
      'Limite convertido em saldo na sua conta do Nubank - 1/2',
      'credit_limit_conversion',
      'LIMITE CONVERTIDO EM SALDO',
    ],
    ['Parcelamento de Fatura (08/Outubro) - 6/6', 'invoice_installment', 'PARCELAMENTO DE FATURA'],
    [
      'Valor adicionado na conta por cartão de crédito - Valor adicionado para Pix no Crédito',
      'pix_credit_deposit',
      'VALOR ADICIONADO NA CONTA POR CARTAO DE CREDITO',
    ],
  ])('"%s" → %s', (raw, kind, key) => {
    const r = n(raw);
    expect(r.kind).toBe(kind);
    expect(r.key).toBe(key);
  });

  it('Pix no Crédito: contraparte e parcela', () => {
    expect(n('Pix no Crédito - Beltrano Exemplo - 1/2')).toEqual({
      key: 'PIX NO CREDITO BELTRANO EXEMPLO',
      kind: 'pix_credit',
      counterparty: 'BELTRANO EXEMPLO',
      installment: { number: 1, count: 2 },
    });
    expect(n('Pix no Crédito - FULANO DE TAL').key).toBe(n('Pix no Crédito - Fulano de Tal').key);
  });

  it('IOF de "X": ref e chave da compra', () => {
    expect(n('IOF de "Servico Nuvem Exemplo"')).toEqual({
      key: 'IOF SERVICO NUVEM EXEMPLO',
      kind: 'iof',
      ref: 'Servico Nuvem Exemplo',
    });
  });

  it('Estorno de "X" (fantasia): ref com prefixo de plataforma', () => {
    expect(n('Estorno de "99food *Restaurante Exemplo" (99 Food)')).toEqual({
      key: 'ESTORNO 99FOOD RESTAURANTE EXEMPLO',
      kind: 'refund',
      ref: '99food *Restaurante Exemplo',
    });
    expect(n('Estorno de "Loja"').kind).toBe('refund');
  });
});

describe('normalizeDescription: Caixinha (reserva)', () => {
  it.each([
    ['Aplicação RDB', 'reserve_deposit', 'APLICACAO RDB'],
    ['Resgate RDB', 'reserve_redemption', 'RESGATE RDB'],
    ['Dinheiro guardado', 'reserve_deposit', 'DINHEIRO GUARDADO'],
    [
      'Dinheiro guardado na Caixinha Viagem',
      'reserve_deposit',
      'DINHEIRO GUARDADO NA CAIXINHA VIAGEM',
    ],
    ['Dinheiro resgatado', 'reserve_redemption', 'DINHEIRO RESGATADO'],
    [
      'Dinheiro resgatado - Caixinha Reserva',
      'reserve_redemption',
      'DINHEIRO RESGATADO CAIXINHA RESERVA',
    ],
    ['Aplicação Caixinha', 'reserve_deposit', 'APLICACAO CAIXINHA'],
    ['Aplicação na Caixinha - Reserva', 'reserve_deposit', 'APLICACAO NA CAIXINHA RESERVA'],
    ['Depósito em Caixinha', 'reserve_deposit', 'DEPOSITO EM CAIXINHA'],
    ['Resgate Caixinha', 'reserve_redemption', 'RESGATE CAIXINHA'],
    ['Resgate da Caixinha Reserva', 'reserve_redemption', 'RESGATE DA CAIXINHA RESERVA'],
    ['Aplicação RDB - Caixinha', 'reserve_deposit', 'APLICACAO RDB CAIXINHA'],
    ['Caixinha Reserva', 'reserve_movement', 'CAIXINHA RESERVA'],
    ['CAIXINHAS', 'reserve_movement', 'CAIXINHAS'],
  ])('"%s" → %s (chave natural %s)', (raw, kind, key) => {
    const r = n(raw);
    expect(r.kind).toBe(kind);
    expect(r.key).toBe(key);
  });

  it.each([
    // Pix e transferência para uma pessoa nunca viram reserva, mesmo com a palavra no nome
    ['Transferência enviada pelo Pix - CAIXINHA DA SILVA - •••.123.456-•• - BANCO', 'pix_sent'],
    ['Transferência enviada - Dinheiro Guardado Exemplo - BANCO', 'transfer_sent'],
    ['Transferência recebida pelo Pix - FULANO CAIXINHA - •••.123.456-•• - BANCO', 'pix_received'],
    // compra com a palavra no meio ou como plataforma
    ['Compra no débito - Caixinha Bar', 'generic'],
    ['Bar da Caixinha', 'generic'],
    ['Caixinhabar', 'generic'],
    ['Dinheiro', 'generic'],
    ['Aplicação', 'generic'],
    ['Resgate', 'generic'],
    ['Resgate Seguro Exemplo', 'generic'],
  ])('"%s" não é reserva (%s)', (raw, kind) => {
    expect(n(raw).kind).toBe(kind);
  });
});

describe('normalizeDescription: Pix e transferências da conta', () => {
  it.each([
    [
      'Transferência enviada pelo Pix - FULANO DE TAL - •••.123.456-•• - NU PAGAMENTOS - IP (0260) Agência: 1 Conta: 1234567-8',
      'pix_sent',
      'PIX FULANO DE TAL',
      'cpf',
    ],
    [
      'Transferência recebida pelo Pix - Fulano de Tal - •••.123.456-•• - BANCO EXEMPLO S.A. (0001) Agência: 1 Conta: 12345-6',
      'pix_received',
      'PIX FULANO DE TAL',
      'cpf',
    ],
    [
      'Transferência enviada pelo Pix - EMPRESA EXEMPLO LTDA - 12.345.678/0001-90 - BANCO EXEMPLO S.A. (0001) Agência: 1 Conta: 9999-0',
      'pix_sent',
      'PIX EMPRESA EXEMPLO LTDA',
      'cnpj',
    ],
    [
      'Transferência enviada pelo Pix - 12.345.678 FULANO DE TAL - 12.345.678/0001-90 - BANCO (0001) Agência: 1 Conta: 1-0',
      'pix_sent',
      'PIX FULANO DE TAL',
      'cnpj',
    ],
    [
      'Transferência Recebida - Fulano de Tal - •••.123.456-•• - NU PAGAMENTOS - IP (0260) Agência: 1 Conta: 1-0',
      'transfer_received',
      'TRANSFERENCIA FULANO DE TAL',
      'cpf',
    ],
    [
      'Transferência enviada pelo Pix - Sem Documento - Banco X',
      'pix_sent',
      'PIX SEM DOCUMENTO',
      undefined,
    ],
  ])('%s', (raw, kind, key, docKind) => {
    const r = n(raw);
    expect(r.kind).toBe(kind);
    expect(r.key).toBe(key);
    expect(r.docKind).toBe(docKind);
    expect(r.counterparty).toBe(key.replace(/^(PIX|TRANSFERENCIA) /, ''));
  });
});

// Gerador de descrições "parecidas com Nubank" para as propriedades.
const piece = fc.constantFrom(
  'Pix no Crédito - ',
  'Transferência enviada pelo Pix - ',
  'IOF de "',
  'Estorno de "',
  '"',
  ' (99 Food)',
  'Mp *',
  'Ifd*',
  'Pagamento recebido',
  'Limite convertido em saldo',
  'Crédito em conta',
  ' - Parcela 2/10',
  ' - 3/4',
  ' - 0/3',
  '•••.123.456-••',
  '12.345.678/0001-90',
  '12.345.678',
  '12345678',
  'Fulano',
  'Café',
  'AB1234',
  '99999',
  ' ',
  '-',
  '*',
  'ç',
  'Ü',
);
const nubankLike = fc.array(piece, { maxLength: 8 }).map((xs) => xs.join(''));
const anyText = fc.oneof(nubankLike, fc.string(), fc.string({ unit: 'grapheme' }));

describe('propriedades de normalizeDescription', () => {
  it('idempotente: n(n(x).key).key = n(x).key', () => {
    fc.assert(
      fc.property(anyText, (x) => {
        const k = n(x).key;
        expect(n(k).key).toBe(k);
      }),
      { numRuns: 20000 },
    );
  });

  it('chave nunca vazia e só [A-Z0-9 ] sem espaços duplos nas pontas', () => {
    fc.assert(
      fc.property(anyText, (x) => {
        const k = n(x).key;
        expect(k).toMatch(/^[A-Z0-9]+(?: [A-Z0-9]+)*$/);
      }),
      { numRuns: 3000 },
    );
  });

  it('invariante a acento, caixa e espaços', () => {
    fc.assert(
      fc.property(nubankLike, (x) => {
        const variant = ` ${x.toUpperCase().normalize('NFD')}  `.replace(/ /g, '  ');
        expect(n(variant).key).toBe(n(x).key);
      }),
      { numRuns: 2000 },
    );
  });

  it('sufixo de parcela não altera o resto', () => {
    fc.assert(
      fc.property(
        nubankLike,
        fc.integer({ min: 1, max: 24 }),
        fc.integer({ min: 0, max: 24 }),
        (x, k, extra) => {
          fc.pre(splitInstallmentSuffix(x).installment === undefined && x.trim() !== '');
          const r = n(`${x} - Parcela ${k}/${k + extra}`);
          expect(r.key).toBe(n(x).key);
          expect(r.installment).toEqual({ number: k, count: k + extra });
        },
      ),
      { numRuns: 2000 },
    );
  });
});

describe('foldText', () => {
  it('tira acento, põe em maiúsculas e colapsa espaços', () => {
    expect(foldText('  Crédito   em\tconta ')).toBe('CREDITO EM CONTA');
  });
});
