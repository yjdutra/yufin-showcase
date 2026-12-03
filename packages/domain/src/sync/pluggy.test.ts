// Fixtures sintéticas no formato do Pluggy (nomes, documentos e valores inventados).
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type CivilDate, parseCivilDate } from '../civil-date.ts';
import { classifyNubankLine } from '../import/classify.ts';
import type { StatementEntity } from '../import/types.ts';
import { DEFAULT_CARD_CYCLE, type InvoiceCycleConfig } from '../invoice-cycle.ts';
import { describeMerchant, merchantKey } from '../merchants/merchant.ts';
import {
  caixinhaBalance,
  formatNubankDocument,
  invoiceForPluggyLine,
  isCaixinhaInvestment,
  mapPluggyTransaction,
  mapPluggyTransactions,
  nominalDueDate,
  type PluggyBillLike,
  type PluggyTransactionLike,
  pluggyAmountToCents,
  pluggyCivilDate,
} from './pluggy.ts';

const d = (s: string): CivilDate => parseCivilDate(s);

const CPF_A = { type: 'CPF', value: '123.456.789-09' };
const CPF_B = { type: 'CPF', value: '987.111.222-00' };
const CNPJ_A = { type: 'CNPJ', value: '12.345.678/0001-95' };
const SELF = { name: null, documentNumber: { type: 'CPF', value: '000.111.222-33' } };

let seq = 0;
/** Lançamento da conta corrente no formato do Pluggy. */
function acc(p: Partial<PluggyTransactionLike> & Pick<PluggyTransactionLike, 'amount' | 'type'>) {
  seq++;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    date: '2026-02-10T15:00:00.000Z',
    description: p.descriptionRaw ?? '',
    status: 'POSTED',
    currencyCode: 'BRL',
    creditCardMetadata: null,
    ...p,
  } as PluggyTransactionLike;
}

/** Lançamento do cartão no formato do Pluggy (compra > 0). */
function card(
  p: Partial<PluggyTransactionLike> &
    Pick<PluggyTransactionLike, 'amount' | 'description'> & {
      post?: string;
      k?: number;
      n?: number;
      billId?: string | null;
    },
) {
  seq++;
  const { post = '2026-02-10', k, n, billId = 'bill-1', ...rest } = p;
  return {
    id: `00000000-0000-4000-9000-${String(seq).padStart(12, '0')}`,
    date: `${post}T03:00:00.000Z`,
    descriptionRaw: p.description,
    type: 'DEBIT',
    status: 'POSTED',
    operationType: 'PAGAMENTO',
    currencyCode: 'BRL',
    paymentData: null,
    creditCardMetadata: {
      billId,
      billPostDate: post,
      ...(k !== undefined ? { installmentNumber: k, totalInstallments: n } : {}),
    },
    ...rest,
  } as PluggyTransactionLike;
}

const pixTo = (name: string, doc = CPF_A, routing = '341') => ({
  payer: SELF,
  receiver: { name, documentNumber: doc, routingNumber: routing },
  paymentMethod: 'PIX',
});
const pixFrom = (name: string, doc = CPF_B, routing = '341', ispb = '60701190') => ({
  payer: { name, documentNumber: doc, routingNumber: routing, routingNumberISPB: ispb },
  receiver: SELF,
  paymentMethod: 'PIX',
});

// --- valor -------------------------------------------------------------------------------

describe('pluggyAmountToCents', () => {
  it.each([
    [0, 0, true],
    [12.5, 1250, true],
    [0.1, 10, true],
    [0.07, 7, true],
    [96.3, 9630, true],
    [1234.56, 123456, true],
    [-45.9, 4590, true],
    [6500, 650000, true],
    [1.005, 101, false],
    [1.004, 100, false],
    [1e-7, 0, false],
  ])('%s → %s centavos (exato: %s)', (amount, expected, exact) => {
    const r = pluggyAmountToCents(amount);
    expect(r.cents).toBe(expected);
    expect(r.exact).toBe(exact);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, 1e16])('recusa %s', (x) => {
    expect(() => pluggyAmountToCents(x)).toThrow(RangeError);
  });

  it('propriedade: todo valor com 2 casas volta exato (sem erro de ponto flutuante)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000_000_000_000 }), (c) => {
        expect(pluggyAmountToCents(c / 100)).toEqual({ cents: c, exact: true });
        expect(pluggyAmountToCents(-c / 100).cents).toBe(c);
      }),
    );
  });
});

// --- datas -------------------------------------------------------------------------------

describe('pluggyCivilDate', () => {
  it.each([
    ['2026-02-10', '2026-02-10'],
    ['2026-08-10T00:00:00.000Z', '2026-08-10'], // só data (fatura): não volta um dia
    ['2026-08-10T00:00:00Z', '2026-08-10'],
    ['2026-03-01T02:30:00.000Z', '2026-02-28'], // 23:30 de São Paulo
    ['2028-03-01T01:00:00.000Z', '2028-02-29'], // bissexto
    ['2027-01-01T02:59:59.999Z', '2026-12-31'], // virada de ano
    ['2027-01-01T03:00:00.000Z', '2027-01-01'],
    ['2026-02-10T12:00:00-03:00', '2026-02-10'],
  ])('%s → %s', (input, expected) => {
    expect(pluggyCivilDate(input)).toBe(expected);
  });

  it.each(['2026-02-30', '10/02/2026', '', 'ontem', '2026-02-10T25:00:00Z'])('recusa %s', (s) => {
    expect(() => pluggyCivilDate(s)).toThrow(RangeError);
  });
});

describe('formatNubankDocument', () => {
  it.each([
    [CPF_A, '•••.456.789-••'],
    [{ type: 'CPF', value: '12345678909' }, '•••.456.789-••'],
    [CNPJ_A, '12.345.678/0001-95'],
    [{ type: 'CNPJ', value: '12345678000195' }, '12.345.678/0001-95'],
    [{ type: 'CPF', value: '123' }, null],
    [{ type: 'CNPJ', value: '123.456.789-09' }, null],
    [null, null],
  ])('%j → %s', (doc, expected) => {
    expect(formatNubankDocument(doc)).toBe(expected);
  });
});

// --- reescrita: mesmo classify e merchantKey do CSV ---------------------------------------

type Case = [string, StatementEntity, PluggyTransactionLike, string, string];

const BANK = 'BANCO EXEMPLO S.A. (0001) Agência: 1 Conta: 12345-6';

const CASES: Case[] = [
  [
    'Pix enviado ("Transferência enviada|NOME")',
    'checking',
    acc({
      amount: -150,
      type: 'DEBIT',
      operationType: 'PIX',
      descriptionRaw: 'Transferência enviada|FULANO DE TAL',
      paymentData: pixTo('FULANO DE TAL'),
    }),
    'Transferência enviada pelo Pix - FULANO DE TAL - •••.456.789-••',
    `Transferência enviada pelo Pix - FULANO DE TAL - •••.456.789-•• - ${BANK}`,
  ],
  [
    'Pix enviado (variante "pelo Pix", nome em caixa mista)',
    'checking',
    acc({
      amount: -20,
      type: 'DEBIT',
      operationType: 'PIX',
      descriptionRaw: 'Transferência enviada pelo Pix|Fulano de Tal',
      paymentData: pixTo('Fulano de Tal'),
    }),
    'Transferência enviada pelo Pix - Fulano de Tal - •••.456.789-••',
    `Transferência enviada pelo Pix - FULANO DE TAL - •••.456.789-•• - ${BANK}`,
  ],
  [
    'Pix enviado para empresa (CNPJ)',
    'checking',
    acc({
      amount: -89.9,
      type: 'DEBIT',
      operationType: 'PIX',
      descriptionRaw: 'Transferência enviada|ENERGIA EXEMPLO S/A',
      paymentData: pixTo('ENERGIA EXEMPLO S/A', CNPJ_A, '001'),
    }),
    'Transferência enviada pelo Pix - ENERGIA EXEMPLO S/A - 12.345.678/0001-95',
    `Transferência enviada pelo Pix - ENERGIA EXEMPLO S/A - 12.345.678/0001-95 - ${BANK}`,
  ],
  [
    'Pix recebido de outro banco',
    'checking',
    acc({
      amount: 300,
      type: 'CREDIT',
      operationType: 'PIX',
      descriptionRaw: 'Transferência Recebida|BELTRANA SOUZA',
      paymentData: pixFrom('BELTRANA SOUZA'),
    }),
    'Transferência recebida pelo Pix - BELTRANA SOUZA - •••.111.222-••',
    `Transferência recebida pelo Pix - BELTRANA SOUZA - •••.111.222-•• - ${BANK}`,
  ],
  [
    'recebida de conta Nubank (o CSV não diz "pelo Pix")',
    'checking',
    acc({
      amount: 50,
      type: 'CREDIT',
      operationType: 'PIX',
      descriptionRaw: 'Transferência Recebida|Beltrana Souza',
      paymentData: pixFrom('Beltrana Souza', CPF_B, '260', '18236120'),
    }),
    'Transferência Recebida - Beltrana Souza - •••.111.222-••',
    'Transferência Recebida - Beltrana Souza - •••.111.222-•• - NU PAGAMENTOS - IP (0260) Agência: 1 Conta: 1234-5',
  ],
  [
    'perna do Pix no crédito na conta',
    'checking',
    acc({
      amount: 150,
      type: 'CREDIT',
      operationType: 'TRANSFERENCIA_MESMA_INSTITUICAO',
      descriptionRaw:
        'Valor adicionado na conta por cartão de crédito | Valor adicionado para PIX no Crédito',
    }),
    'Valor adicionado na conta por cartão de crédito - Valor adicionado para PIX no Crédito',
    'Valor adicionado na conta por cartão de crédito - Valor adicionado para Pix no Crédito',
  ],
  [
    'pagamento de fatura',
    'checking',
    acc({
      amount: -2500,
      type: 'DEBIT',
      operationType: 'OUTROS',
      descriptionRaw: 'Pagamento de fatura',
    }),
    'Pagamento de fatura',
    'Pagamento de fatura',
  ],
  [
    'crédito em conta',
    'checking',
    acc({
      amount: 3.5,
      type: 'CREDIT',
      operationType: 'OUTROS',
      descriptionRaw: 'Crédito em conta',
    }),
    'Crédito em conta',
    'Crédito em conta',
  ],
  [
    '"Resgate de Cashback" vira "Crédito em conta" (como no CSV)',
    'checking',
    acc({
      amount: 2.1,
      type: 'CREDIT',
      operationType: 'OUTROS',
      descriptionRaw: 'Resgate de Cashback',
      category: 'Cashback',
    }),
    'Crédito em conta',
    'Crédito em conta',
  ],
  [
    'resgate da reserva (RDB)',
    'checking',
    acc({
      amount: 100,
      type: 'CREDIT',
      operationType: 'RESGATE_APLIC_FINANCEIRA',
      descriptionRaw: 'Resgate RDB',
    }),
    'Resgate RDB',
    'Resgate RDB',
  ],
  [
    'compra à vista no cartão (descrição igual)',
    'credit_card',
    card({ amount: 12.5, description: 'Padaria Exemplo' }),
    'Padaria Exemplo',
    'Padaria Exemplo',
  ],
  [
    'compra com plataforma (IFD*)',
    'credit_card',
    card({ amount: 42, description: 'IFD*Restaurante Exemplo' }),
    'IFD*Restaurante Exemplo',
    'Ifd*Restaurante Exemplo',
  ],
  [
    'compra parcelada ("X 3/10" → "X - Parcela 3/10")',
    'credit_card',
    card({ amount: 100, description: 'Loja Exemplo 3/10', k: 3, n: 10 }),
    'Loja Exemplo - Parcela 3/10',
    'Loja Exemplo - Parcela 3/10',
  ],
  [
    'Pix no crédito (o Pluggy traz só o nome)',
    'credit_card',
    card({
      amount: 154.5,
      description: 'FULANO DE TAL',
      operationType: 'OPERACOES_CREDITO_CONTRATADAS_CARTAO',
      category: 'Transfers',
    }),
    'Pix no Crédito - FULANO DE TAL',
    'Pix no Crédito - FULANO DE TAL',
  ],
  [
    'Pix no crédito parcelado',
    'credit_card',
    card({
      amount: 80.25,
      description: 'Fulano de Tal',
      operationType: 'OPERACOES_CREDITO_CONTRATADAS_CARTAO',
      k: 1,
      n: 2,
    }),
    'Pix no Crédito - Fulano de Tal - 1/2',
    'Pix no Crédito - FULANO DE TAL - 1/2',
  ],
  [
    'limite convertido parcelado',
    'credit_card',
    card({
      amount: 500,
      description: 'Limite convertido em saldo na sua conta do Nubank',
      operationType: 'OPERACOES_CREDITO_CONTRATADAS_CARTAO',
      k: 2,
      n: 2,
    }),
    'Limite convertido em saldo na sua conta do Nubank - 2/2',
    'Limite convertido em saldo na sua conta do Nubank - 2/2',
  ],
  [
    'parcelamento de fatura (k/N do metadado, não do título)',
    'credit_card',
    card({
      amount: 321,
      description: 'Parcelamento de Fatura 9/9',
      operationType: 'OPERACOES_CREDITO_CONTRATADAS_CARTAO',
      k: 6,
      n: 6,
    }),
    'Parcelamento de Fatura - 6/6',
    'Parcelamento de Fatura (08/Outubro) - 6/6',
  ],
  [
    'pagamento recebido',
    'credit_card',
    card({
      amount: -2500,
      type: 'CREDIT',
      description: 'Pagamento recebido',
      operationType: 'PAGAMENTO_FATURA',
    }),
    'Pagamento recebido',
    'Pagamento recebido',
  ],
];

describe('mapPluggyTransaction: reescrita no padrão do CSV', () => {
  it.each(CASES)('%s', (_label, kind, tx, expected, csvLine) => {
    const { entry, warnings } = mapPluggyTransaction(tx, kind);
    expect(entry.description).toBe(expected);
    expect(warnings).toEqual([]);
    const a = classifyNubankLine({ entity: kind, description: entry.description });
    const b = classifyNubankLine({ entity: kind, description: csvLine });
    expect({ lineClass: a.lineClass, kind: a.kind, hint: a.systemHint }).toEqual({
      lineClass: b.lineClass,
      kind: b.kind,
      hint: b.systemHint,
    });
    expect(merchantKey(entry.description, kind)).toBe(merchantKey(csvLine, kind));
    expect(a.normalized.installment).toEqual(b.normalized.installment);
  });

  it('documento do Pix vira o tipo da entidade (CPF → pessoa, CNPJ → empresa)', () => {
    const [, , person] = CASES[0] as Case;
    const [, , company] = CASES[2] as Case;
    const p = describeMerchant(
      mapPluggyTransaction(person, 'checking').entry.description,
      'checking',
    );
    const c = describeMerchant(
      mapPluggyTransaction(company, 'checking').entry.description,
      'checking',
    );
    expect([p.docKind, p.kind]).toEqual(['cpf', 'person']);
    expect([c.docKind, c.kind]).toEqual(['cnpj', 'business']);
  });

  it('nunca grava o CPF completo (só o trecho que o Nubank mostra)', () => {
    const [, , tx] = CASES[0] as Case;
    expect(mapPluggyTransaction(tx, 'checking').entry.description).not.toContain('123.456.789-09');
  });

  it('padrão sem regra: mantém o texto e avisa', () => {
    const r = mapPluggyTransaction(
      acc({
        amount: -30,
        type: 'DEBIT',
        operationType: 'OUTROS',
        descriptionRaw: 'Compra no débito|PADARIA EXEMPLO',
      }),
      'checking',
    );
    expect(r.entry.description).toBe('Compra no débito - PADARIA EXEMPLO');
    expect(r.rule).toBe('unchanged');
    expect(r.warnings.map((w) => w.code)).toEqual(['UNKNOWN_DESCRIPTION']);
  });

  it('operação do cartão sem regra (TARIFA que não é IOF): mantém e avisa', () => {
    const r = mapPluggyTransaction(
      card({ amount: 10, description: 'Tarifa Exemplo', operationType: 'TARIFA' }),
      'credit_card',
    );
    expect(r.entry.description).toBe('Tarifa Exemplo');
    expect(r.warnings.map((w) => w.code)).toEqual(['UNKNOWN_DESCRIPTION']);
  });

  it('transferência sem nome: avisa', () => {
    const r = mapPluggyTransaction(
      acc({
        amount: -5,
        type: 'DEBIT',
        operationType: 'PIX',
        descriptionRaw: 'Transferência enviada|',
      }),
      'checking',
    );
    expect(r.warnings.map((w) => w.code)).toEqual(['MISSING_COUNTERPARTY']);
  });

  it('nome com " - " ou "|" não quebra o padrão', () => {
    const r = mapPluggyTransaction(
      acc({
        amount: -5,
        type: 'DEBIT',
        operationType: 'PIX',
        descriptionRaw: 'Transferência enviada|LOJA - FILIAL|CENTRO',
        paymentData: pixTo('x', CNPJ_A),
      }),
      'checking',
    );
    expect(merchantKey(r.entry.description, 'checking')).toBe('PIX:LOJA FILIAL CENTRO');
  });

  it('categoria do Pluggy vai como sourceCategory (só informativa)', () => {
    const [, , tx] = CASES[8] as Case;
    expect(mapPluggyTransaction(tx, 'checking').entry.sourceCategory).toBe('Cashback');
  });
});

describe('mapPluggyTransaction: data, sinal, parcela', () => {
  it.each([
    ['conta, débito', 'checking', acc({ amount: -45.9, type: 'DEBIT' }), -4590],
    ['conta, crédito', 'checking', acc({ amount: 6500, type: 'CREDIT' }), 650000],
    ['cartão, compra', 'credit_card', card({ amount: 12.5, description: 'X' }), -1250],
    [
      'cartão, estorno',
      'credit_card',
      card({ amount: -35.2, type: 'CREDIT', description: 'X', operationType: 'PAGAMENTO' }),
      3520,
    ],
    ['valor zero', 'credit_card', card({ amount: 0, description: 'X' }), 0],
    ['valor zero negativo', 'checking', acc({ amount: -0, type: 'DEBIT' }), 0],
  ] as const)('sinal pelo type: %s', (_l, kind, tx, expected) => {
    const { entry } = mapPluggyTransaction(tx, kind);
    expect(Object.is(entry.amountCents, expected)).toBe(true);
  });

  it('type desconhecido: sinal pelo valor e aviso', () => {
    const r = mapPluggyTransaction(acc({ amount: -10, type: 'OTHER' }), 'checking');
    expect(r.entry.amountCents).toBe(-1000);
    expect(r.warnings.map((w) => w.code)).toContain('UNKNOWN_TYPE');
  });

  it('compra internacional usa o valor em BRL', () => {
    const r = mapPluggyTransaction(
      card({
        amount: 7.5,
        currencyCode: 'USD',
        amountInAccountCurrency: 40.12,
        description: 'Servico Exemplo',
      }),
      'credit_card',
    );
    expect(r.entry.amountCents).toBe(-4012);
    expect(r.warnings).toEqual([]);
  });

  it('moeda estrangeira sem conversão: avisa', () => {
    const r = mapPluggyTransaction(
      card({ amount: 7.5, currencyCode: 'USD', description: 'Servico Exemplo' }),
      'credit_card',
    );
    expect(r.warnings.map((w) => w.code)).toEqual(['FOREIGN_CURRENCY']);
  });

  it('cartão: data = billPostDate (a date do Pluggy pode ser outro dia)', () => {
    const tx = { ...card({ amount: 1, description: 'X', post: '2026-01-31' }) };
    const r = mapPluggyTransaction({ ...tx, date: '2026-02-01T03:00:00.000Z' }, 'credit_card');
    expect(r.entry.date).toBe('2026-01-31');
  });

  it('cartão sem billPostDate: data em São Paulo e aviso', () => {
    const tx = card({ amount: 1, description: 'X' });
    const r = mapPluggyTransaction(
      { ...tx, date: '2026-03-01T02:00:00.000Z', creditCardMetadata: { billId: null } },
      'credit_card',
    );
    expect(r.entry.date).toBe('2026-02-28');
    expect(r.warnings.map((w) => w.code)).toEqual(['MISSING_BILL_POST_DATE']);
  });

  it('conta: date no fuso de São Paulo', () => {
    const r = mapPluggyTransaction(
      acc({ amount: -1, type: 'DEBIT', date: '2027-01-01T02:30:00.000Z' }),
      'checking',
    );
    expect(r.entry.date).toBe('2026-12-31');
  });

  it.each([
    [3, 10, { number: 3, count: 10 }, []],
    [12, 12, { number: 12, count: 12 }, []],
    [1, 1, undefined, []], // parcela única: sem sufixo, como compra à vista
    [0, 3, undefined, ['BAD_INSTALLMENT']],
    [4, 3, undefined, ['BAD_INSTALLMENT']],
  ])('parcela %s/%s', (k, n, expected, codes) => {
    const r = mapPluggyTransaction(
      card({ amount: 10, description: 'Loja X', k, n }),
      'credit_card',
    );
    expect(r.entry.installment).toEqual(expected);
    expect(r.warnings.map((w) => w.code)).toEqual(codes);
  });

  it('pendente, billId e externalId', () => {
    const tx = card({ amount: 1, description: 'X', status: 'PENDING', billId: null });
    const { entry } = mapPluggyTransaction(tx, 'credit_card');
    expect(entry).toMatchObject({ pending: true, billId: null, externalId: tx.id });
    expect(mapPluggyTransaction(acc({ amount: 1, type: 'CREDIT' }), 'checking').entry.billId).toBe(
      null,
    );
  });
});

describe('mapPluggyTransactions: IOF e estorno ligados à compra', () => {
  const foreign = card({
    amount: 7.5,
    currencyCode: 'USD',
    amountInAccountCurrency: 40.12,
    description: 'Servico Exemplo',
    post: '2026-03-17',
  });
  const iof = card({
    amount: 1.42,
    description: 'IOF de compra internacional',
    operationType: 'TARIFA',
    post: '2026-03-17',
  });
  const purchase = card({
    amount: 35.2,
    description: 'IFD*Restaurante Exemplo',
    post: '2026-03-02',
  });
  const refund = card({
    amount: -35.2,
    type: 'CREDIT',
    description: 'Estorno de compra',
    operationType: 'ESTORNO',
    post: '2026-03-15',
  });

  it('IOF sozinho: referência genérica, continua encargo de IOF', () => {
    const r = mapPluggyTransaction(iof, 'credit_card');
    expect(r.entry.description).toBe('IOF de "compra internacional"');
    expect(
      classifyNubankLine({ entity: 'credit_card', description: r.entry.description }),
    ).toMatchObject({ lineClass: 'iof', systemHint: 'iof_internacional' });
    expect(r.warnings.map((w) => w.code)).toEqual(['IOF_UNLINKED']);
  });

  it('IOF no lote: liga à compra internacional do mesmo dia (igual ao CSV)', () => {
    const [, r] = mapPluggyTransactions([foreign, iof], 'credit_card');
    expect(r?.entry.description).toBe('IOF de "Servico Exemplo"');
    expect(r?.warnings).toEqual([]);
    expect(merchantKey(r?.entry.description ?? '', 'credit_card')).toBe(
      merchantKey('IOF de "Servico Exemplo"', 'credit_card'),
    );
  });

  it('IOF com duas compras internacionais no dia: não liga', () => {
    const other = { ...foreign, id: 'outra', description: 'Outro Servico' };
    const [, , r] = mapPluggyTransactions([foreign, other, iof], 'credit_card');
    expect(r?.warnings.map((w) => w.code)).toEqual(['IOF_UNLINKED']);
  });

  it('estorno no lote: liga à compra de mesmo valor (igual ao CSV)', () => {
    const [, r] = mapPluggyTransactions([purchase, refund], 'credit_card');
    const csv = 'Estorno de "IFD*Restaurante Exemplo" (Restaurante Exemplo)';
    expect(r?.entry.description).toBe('Estorno de "IFD*Restaurante Exemplo"');
    expect(r?.entry.amountCents).toBe(3520);
    expect(merchantKey(r?.entry.description ?? '', 'credit_card')).toBe(
      merchantKey(csv, 'credit_card'),
    );
    expect(
      classifyNubankLine({ entity: 'credit_card', description: r?.entry.description ?? '' }),
    ).toMatchObject({ lineClass: 'refund', systemHint: 'estorno' });
  });

  it('estorno sem a compra (ou compra depois do estorno): genérico e aviso', () => {
    const later = { ...purchase, creditCardMetadata: { billId: 'b', billPostDate: '2026-03-20' } };
    const [, r] = mapPluggyTransactions([later, refund], 'credit_card');
    expect(r?.entry.description).toBe('Estorno de "compra"');
    expect(r?.warnings.map((w) => w.code)).toEqual(['REFUND_UNLINKED']);
  });

  it('conta corrente: lote = mapeamento linha a linha', () => {
    const txs = [CASES[0]?.[2], CASES[3]?.[2]] as PluggyTransactionLike[];
    expect(mapPluggyTransactions(txs, 'checking')).toEqual(
      txs.map((t) => mapPluggyTransaction(t, 'checking')),
    );
  });
});

// --- fatura ------------------------------------------------------------------------------

describe('invoiceForPluggyLine', () => {
  const bills: PluggyBillLike[] = [
    { id: 'b-ago', dueDate: '2026-08-10T00:00:00.000Z', closeDate: '2026-08-01T00:00:00.000Z' },
    { id: 'b-mar', dueDate: '2026-03-09T00:00:00.000Z' },
    { id: 'b-set', dueDate: '2026-09-08' },
    { id: 'b-dez', dueDate: '2026-12-08T00:00:00.000Z' },
    { id: 'b-longe', dueDate: '2026-08-20' },
  ];

  it.each([
    ['b-ago', '2026-07-15', '2026-08-08', '2026-08-10'], // vencimento adiado para o dia 10
    ['b-mar', '2026-02-28', '2026-03-08', '2026-03-09'],
    ['b-set', '2026-08-31', '2026-09-08', '2026-09-08'],
    ['b-dez', '2026-11-30', '2026-12-08', '2026-12-08'],
  ])('com billId %s: vencimento nominal do ciclo', (billId, date, due, billDue) => {
    const r = invoiceForPluggyLine({ billId, date: d(date) }, bills, DEFAULT_CARD_CYCLE);
    expect(r).toEqual({ dueDate: due, source: 'bill', billDueDate: billDue, warnings: [] });
  });

  it.each([
    ['2026-01-01', '2026-02-08'],
    ['2026-01-31', '2026-02-08'],
    ['2026-02-28', '2026-03-08'],
    ['2028-02-29', '2028-03-08'],
    ['2026-12-31', '2027-01-08'],
    ['2027-01-01', '2027-02-08'],
  ])('sem billId (fatura aberta): %s → %s', (date, due) => {
    const r = invoiceForPluggyLine({ billId: null, date: d(date) }, bills, DEFAULT_CARD_CYCLE);
    expect(r).toEqual({ dueDate: due, source: 'open', warnings: [] });
  });

  it('billId desconhecido: fatura aberta e aviso', () => {
    const r = invoiceForPluggyLine(
      { billId: 'x', date: d('2026-10-05') },
      bills,
      DEFAULT_CARD_CYCLE,
    );
    expect(r.dueDate).toBe('2026-11-08');
    expect(r.source).toBe('open');
    expect(r.warnings.map((w) => w.code)).toEqual(['UNKNOWN_BILL']);
  });

  it('vencimento muito longe do dia do cartão: avisa', () => {
    const r = invoiceForPluggyLine(
      { billId: 'b-longe', date: d('2026-07-10') },
      bills,
      DEFAULT_CARD_CYCLE,
    );
    expect(r.dueDate).toBe('2026-08-08');
    expect(r.warnings.map((w) => w.code)).toEqual(['BILL_DUE_SHIFT']);
  });
});

describe('nominalDueDate', () => {
  const day28: InvoiceCycleConfig = { strategy: 'calendarMonth', dueDay: 28 };
  const due7: InvoiceCycleConfig = { strategy: 'dueMinusDays', dueDay: 7, closingOffsetDays: 7 };
  it.each([
    ['2026-08-10', DEFAULT_CARD_CYCLE, '2026-08-08'],
    ['2026-08-08', DEFAULT_CARD_CYCLE, '2026-08-08'],
    ['2026-03-02', day28, '2026-02-28'], // adiado para o mês seguinte
    ['2027-01-02', day28, '2026-12-28'], // e para o ano seguinte
    ['2026-02-28', day28, '2026-02-28'],
    ['2026-06-08', due7, '2026-06-07'],
  ] as const)('%s → %s', (actual, cfg, expected) => {
    expect(nominalDueDate(d(actual), cfg)).toBe(expected);
  });
});

// --- Caixinha ----------------------------------------------------------------------------

describe('caixinhaBalance', () => {
  it.each([
    ['vazia', [], 0],
    [
      'soma as ativas e ignora as resgatadas',
      [
        { balance: 1000.5, status: 'ACTIVE' },
        { balance: 250.25, status: 'ACTIVE' },
        { balance: 0, status: 'TOTAL_WITHDRAWAL' },
        { balance: 99.99, status: 'TOTAL_WITHDRAWAL' },
      ],
      125075,
    ],
    ['sem status conta', [{ balance: 10 }], 1000],
    ['pendente conta', [{ balance: 10, status: 'PENDING' }], 1000],
    ['saldo ausente conta zero', [{ balance: null, status: 'ACTIVE' }], 0],
    [
      'centavos exatos (0,1 + 0,2)',
      [
        { balance: 0.1, status: 'ACTIVE' },
        { balance: 0.2, status: 'ACTIVE' },
      ],
      30,
    ],
    [
      'só as da Nu Financeira (CDB de outro banco fica fora)',
      [
        {
          balance: 100,
          status: 'ACTIVE',
          issuer: 'Nu Financeira S.A.',
          issuerCNPJ: '30.680.829/0001-43',
        },
        {
          balance: 50,
          status: 'ACTIVE',
          issuer: 'Banco Exemplo S.A.',
          issuerCNPJ: '00.000.000/0001-00',
        },
        { balance: 7, status: 'ACTIVE', issuer: 'NU FINANCEIRA SA' },
        { balance: 3, status: 'ACTIVE', issuer: 'Banco Exemplo' },
      ],
      10700,
    ],
  ])('%s', (_l, investments, expected) => {
    expect(caixinhaBalance(investments)).toBe(expected);
  });

  it('isCaixinhaInvestment: CNPJ vence o nome; sem emissor conta', () => {
    expect(isCaixinhaInvestment({ issuer: 'Banco Exemplo', issuerCNPJ: '30680829000143' })).toBe(
      true,
    );
    expect(isCaixinhaInvestment({ issuer: 'Nu Financeira', issuerCNPJ: '11111111000111' })).toBe(
      false,
    );
    expect(isCaixinhaInvestment({ issuer: 'Nubank Exemplo' })).toBe(false);
    expect(isCaixinhaInvestment({})).toBe(true);
  });
});
