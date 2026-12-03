import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { StatementEntity } from '../import/types.ts';
import { describeMerchant, inferMerchantKind, merchantKey, titleCaseName } from './merchant.ts';

const PIX_SENT =
  'Transferência enviada pelo Pix - FULANO DE TAL - •••.123.456-•• - BANCO EXEMPLO S.A. (0001) Agência: 1 Conta: 1234-5';

describe('merchantKey: as duas pontas do Pix caem na mesma entidade', () => {
  it.each<[string, string, StatementEntity]>([
    ['cartão à vista', 'Pix no Crédito - Fulano de Tal', 'credit_card'],
    ['cartão parcelado', 'Pix no Crédito - Fulano de Tal - 2/3', 'credit_card'],
    ['cartão com acento', 'Pix no Crédito - Fulano de Tál', 'credit_card'],
    ['conta: Pix enviado', PIX_SENT, 'checking'],
    [
      'conta: Pix recebido',
      'Transferência recebida pelo Pix - FULANO DE TAL - •••.123.456-•• - NU PAGAMENTOS - IP (0260) Agência: 1 Conta: 1-0',
      'checking',
    ],
    [
      'conta: transferência sem Pix',
      'Transferência Recebida - Fulano de Tal - •••.123.456-•• - NU PAGAMENTOS - IP (0260) Agência: 1 Conta: 1-0',
      'checking',
    ],
  ])('%s → PIX:FULANO DE TAL', (_l, description, entity) => {
    expect(merchantKey(description, entity)).toBe('PIX:FULANO DE TAL');
  });

  it('empresa com CNPJ no Pix: chave PIX: e tipo empresa', () => {
    const d = describeMerchant(
      'Transferência enviada pelo Pix - EMPRESA EXEMPLO LTDA - 12.345.678/0001-90 - BANCO EXEMPLO S.A. (0001) Agência: 1 Conta: 9999-0',
      'checking',
    );
    expect(d).toMatchObject({
      key: 'PIX:EMPRESA EXEMPLO LTDA',
      kind: 'business',
      confidence: 'high',
      docKind: 'cnpj',
      channel: 'pix',
      systemLine: false,
    });
  });

  it('Pix com CPF: pessoa (alta)', () => {
    expect(describeMerchant(PIX_SENT, 'checking')).toMatchObject({
      kind: 'person',
      confidence: 'high',
      docKind: 'cpf',
      displayName: 'Fulano de Tal',
    });
  });
});

describe('merchantKey: demais linhas', () => {
  it.each<[string, string, StatementEntity, string, boolean]>([
    ['compra comum', 'Padaria Exemplo', 'credit_card', 'PADARIA EXEMPLO', false],
    ['gateway descartado', 'Mp *Padaria Exemplo', 'credit_card', 'PADARIA EXEMPLO', false],
    ['parcela descartada', 'Loja Exemplo - Parcela 3/10', 'credit_card', 'LOJA EXEMPLO', false],
    ['plataforma mantida', 'Ifd*Lanche Bom', 'credit_card', 'IFOOD LANCHE BOM', false],
    [
      'estorno → entidade da compra',
      'Estorno de "Mp *Padaria Exemplo" (Padaria)',
      'credit_card',
      'PADARIA EXEMPLO',
      false,
    ],
    [
      'IOF → entidade da compra, linha de sistema',
      'IOF de "Servico Web"',
      'credit_card',
      'SERVICO WEB',
      true,
    ],
    ['pagamento recebido', 'Pagamento recebido', 'credit_card', 'PAGAMENTO RECEBIDO', true],
    [
      'limite convertido',
      'Limite convertido em saldo na sua conta do Nubank - 1/2',
      'credit_card',
      'LIMITE CONVERTIDO EM SALDO',
      true,
    ],
    [
      'parcelamento de fatura',
      'Parcelamento de Fatura (08/Outubro) - 6/6',
      'credit_card',
      'PARCELAMENTO DE FATURA',
      true,
    ],
    ['pagamento de fatura', 'Pagamento de fatura', 'checking', 'PAGAMENTO DE FATURA', true],
    [
      'perna do Pix no crédito na conta',
      'Valor adicionado na conta por cartão de crédito - Valor adicionado para Pix no Crédito',
      'checking',
      'VALOR ADICIONADO NA CONTA POR CARTAO DE CREDITO',
      true,
    ],
    ['crédito em conta', 'Crédito em conta', 'checking', 'CREDITO EM CONTA', true],
    ['resgate RDB', 'Resgate RDB', 'checking', 'RESGATE RDB', true],
    ['Pix sem nome no cartão', 'Pix no Crédito - 123456', 'credit_card', 'PIX NO CREDITO', false],
    ['vazio', '', 'credit_card', 'SEM DESCRICAO', false],
    [
      'Pix da conta num CSV de cartão vira compra (sem PIX:)',
      PIX_SENT,
      'credit_card',
      'PIX FULANO DE TAL',
      false,
    ],
  ])('%s', (_l, description, entity, key, system) => {
    const d = describeMerchant(description, entity);
    expect(d.key).toBe(key);
    expect(d.systemLine).toBe(system);
    expect(merchantKey(description, entity)).toBe(key);
  });

  it('propriedade: sufixo de parcela não muda a entidade', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,20}$/),
        fc.integer({ min: 1, max: 12 }),
        fc.integer({ min: 0, max: 11 }),
        fc.constantFrom<StatementEntity>('credit_card', 'checking'),
        (name, n, extra, entity) => {
          const total = n + extra;
          for (const base of [name, `Pix no Crédito - ${name}`]) {
            expect(merchantKey(`${base} - ${n}/${total}`, entity)).toBe(merchantKey(base, entity));
          }
        },
      ),
    );
  });
});

describe('inferMerchantKind', () => {
  it.each<[string, 'cpf' | 'cnpj' | undefined, string, string]>([
    ['PIX:RECEITA FEDERAL', undefined, 'government', 'high'],
    ['PIX:PREFEITURA DE EXEMPLO', 'cnpj', 'government', 'high'],
    ['DETRAN EXEMPLO', undefined, 'government', 'high'],
    ['PIX:FULANO DE TAL', 'cpf', 'person', 'high'],
    ['PIX:EMPRESA X', 'cnpj', 'business', 'high'],
    ['PIX:FULANO DE TAL', undefined, 'person', 'medium'],
    ['PIX:EXEMPLO PAGAMENTOS', undefined, 'business', 'medium'],
    ['PIX:LOJA EXEMPLO LTDA', undefined, 'business', 'medium'],
    ['PIX:EXEMPLOBANK', undefined, 'business', 'low'],
    ['PIX:FULANO 2', undefined, 'business', 'low'],
    ['MARIAEXEMPLO', undefined, 'business', 'high'],
    ['PADARIA EXEMPLO', undefined, 'business', 'high'],
  ])('%s (%s) → %s/%s', (key, doc, kind, confidence) => {
    const g = inferMerchantKind(key, doc);
    expect(g.kind).toBe(kind);
    expect(g.confidence).toBe(confidence);
    expect(g.reason.length).toBeGreaterThan(0);
  });
});

describe('titleCaseName', () => {
  it.each([
    ['FULANO DE TAL', 'Fulano de Tal'],
    ['DE SOUZA', 'De Souza'],
    ['MAO DE VACA E CIA', 'Mao de Vaca e Cia'],
    ['  X  Y ', 'X Y'],
    ['', ''],
  ])('%j → %j', (input, out) => {
    expect(titleCaseName(input)).toBe(out);
  });
});
