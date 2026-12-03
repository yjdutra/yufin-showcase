import { classifyNubankLine, type LineClass } from '../import/classify.ts';
import { normalizeDescription } from '../import/normalize.ts';
import type { StatementEntity } from '../import/types.ts';

/**
 * Entidades (estabelecimento, pessoa ou órgão) por trás dos lançamentos. O Yuri dá um apelido e
 * uma categoria padrão a cada entidade (tabelas `merchants` e `merchant_aliases`); a chave do
 * alias vem daqui.
 *
 * `merchantKey(descricao, entidade)`:
 * - **Pix e transferências nominais** (cartão: "Pix no Crédito - <nome>"; conta: "Transferência
 *   enviada/recebida pelo Pix - <nome> - doc…" e "Transferência enviada/Recebida - <nome> - …"):
 *   `PIX:<NOME NORMALIZADO>`. As duas pontas do Pix no crédito caem na mesma entidade, e a pessoa
 *   é a mesma com ou sem Pix. Sem nome → cai na regra geral.
 * - **Estorno de "X"**: a chave de X (o estorno abate a entidade da compra).
 * - **IOF de "X"**: a chave de X, com `systemLine = true` (a categoria vem da dica de sistema
 *   `encargos.iof_internacional`, nunca do padrão da entidade).
 * - **Demais linhas**: `normalizeDescription(descricao).key` (sem acento, sem gateway, sem
 *   parcela, com a plataforma: `IFOOD X`).
 * - Linhas de sistema (pagamento de fatura, Pix no crédito da conta, limite convertido,
 *   parcelamento de fatura, reserva, "Crédito em conta") devolvem a chave constante e
 *   `systemLine = true`: o chamador não deve criar entidade para elas.
 *
 * Mudar esta função muda as chaves gravadas em `merchant_aliases`: trate como versão nova.
 */

export const PIX_MERCHANT_PREFIX = 'PIX:';

export type MerchantKind = 'business' | 'person' | 'government';
export type Confidence = 'high' | 'medium' | 'low';

export interface MerchantKindGuess {
  readonly kind: MerchantKind;
  readonly confidence: Confidence;
  /** Motivo em português, para o Claude explicar ao Yuri. */
  readonly reason: string;
}

export interface MerchantDescriptor extends MerchantKindGuess {
  /** Chave do alias (`PIX:NOME` ou chave normalizada). */
  readonly key: string;
  /** Nome normalizado, sem o prefixo `PIX:`. */
  readonly name: string;
  /** Sugestão de apelido inicial (nome em caixa de título). O Yuri troca. */
  readonly displayName: string;
  readonly channel: 'pix' | 'card' | 'other';
  /** Linha de sistema: não cria entidade e a categoria vem da dica de sistema. */
  readonly systemLine: boolean;
  readonly docKind?: 'cpf' | 'cnpj';
  readonly lineClass: LineClass;
}

const NOMINAL_CLASSES = new Set<LineClass>([
  'pix_credit',
  'pix_sent',
  'pix_received',
  'transfer_sent',
  'transfer_received',
]);

const SYSTEM_CLASSES = new Set<LineClass>([
  'invoice_payment',
  'credit_limit_conversion',
  'invoice_installment',
  'pix_credit_deposit',
  'reserve',
  'account_credit',
  'iof',
]);

// --- tipo da entidade ---------------------------------------------------------------------

/** Termos de órgão público (palavras inteiras na chave normalizada). */
export const GOVERNMENT_TERMS: readonly string[] = [
  'RECEITA FEDERAL',
  'SECRETARIA DA RECEITA',
  'TESOURO NACIONAL',
  'PREFEITURA',
  'MUNICIPIO',
  'GOVERNO',
  'DETRAN',
  'SEFAZ',
  'SECRETARIA',
  'MINISTERIO',
  'TRIBUNAL',
  'INSS',
  'DARF',
  'POLICIA',
  'JUSTICA',
];

/** Termos que indicam empresa (palavras inteiras). */
export const BUSINESS_TERMS: readonly string[] = [
  'LTDA',
  'EIRELI',
  'S A',
  'SA',
  'ME',
  'MEI',
  'EPP',
  'CIA',
  'COMPANHIA',
  'PAGAMENTOS',
  'PAGAMENTO',
  'INSTITUICAO',
  'BANCO',
  'BANK',
  'PAY',
  'FUNDO',
  'INVESTIMENTO',
  'CONSORCIO',
  'DISTRIBUIDORA',
  'COMERCIO',
  'SERVICOS',
  'SOLUCOES',
  'TECNOLOGIA',
  'INTERNET',
  'ENERGIA',
  'TELECOM',
  'SEGUROS',
  'EDITORA',
  'SUPERMERCADO',
  'MERCADO',
  'RESTAURANTE',
  'LANCHONETE',
  'PADARIA',
  'FARMACIA',
  'DROGARIA',
  'LOJA',
  'LOJAS',
  'ACADEMIA',
  'CLINICA',
  'ESCOLA',
  'COLEGIO',
  'FACULDADE',
  'ASSOCIACAO',
  'CONDOMINIO',
  'IMOBILIARIA',
  'BEBIDAS',
  'ALIMENTOS',
  'ATACADO',
  'ATACAREJO',
  'POSTO',
  'AUTO',
  'COM',
  'BR',
];

const hasTerm = (name: string, terms: readonly string[]) => {
  const padded = ` ${name} `;
  return terms.find((t) => padded.includes(` ${t} `));
};

/**
 * Infere se a entidade é empresa, pessoa ou órgão público. Heurística explicável:
 * 1. termo de órgão público ("RECEITA FEDERAL", "PREFEITURA", "DETRAN"…) → `government` (alta);
 * 2. documento: CPF → `person` (alta); CNPJ → `business` (alta);
 * 3. compra no cartão (chave sem `PIX:`) → `business` (alta: quem passa cartão é estabelecimento,
 *    mesmo que o nome pareça de pessoa, como um MEI);
 * 4. Pix com termo de empresa (LTDA, PAGAMENTOS, DISTRIBUIDORA…) → `business` (média);
 * 5. Pix sem documento com 2 a 6 palavras só de letras → `person` (média);
 * 6. resto → `business` (baixa).
 */
export function inferMerchantKind(key: string, docKind?: 'cpf' | 'cnpj'): MerchantKindGuess {
  const isPix = key.startsWith(PIX_MERCHANT_PREFIX);
  const name = isPix ? key.slice(PIX_MERCHANT_PREFIX.length) : key;
  const gov = hasTerm(name, GOVERNMENT_TERMS);
  if (gov) return { kind: 'government', confidence: 'high', reason: `nome contém "${gov}"` };
  if (docKind === 'cpf') return { kind: 'person', confidence: 'high', reason: 'documento é CPF' };
  if (docKind === 'cnpj') {
    return { kind: 'business', confidence: 'high', reason: 'documento é CNPJ' };
  }
  if (!isPix) {
    return { kind: 'business', confidence: 'high', reason: 'compra no cartão (estabelecimento)' };
  }
  const biz = hasTerm(name, BUSINESS_TERMS);
  if (biz) return { kind: 'business', confidence: 'medium', reason: `nome contém "${biz}"` };
  const words = name.split(' ').filter((w) => w !== '');
  if (words.length >= 2 && words.length <= 6 && words.every((w) => /^[A-Z]+$/.test(w))) {
    return {
      kind: 'person',
      confidence: 'medium',
      reason: 'Pix sem documento e nome com cara de pessoa',
    };
  }
  return { kind: 'business', confidence: 'low', reason: 'Pix sem documento; nome de uma palavra' };
}

// --- chave e descritor --------------------------------------------------------------------

const LOWER_WORDS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E']);

/** "MAO DE VACA BURGER" → "Mao de Vaca Burger". Determinística (sem locale). */
export function titleCaseName(name: string): string {
  return name
    .split(' ')
    .filter((w) => w !== '')
    .map((w, i) =>
      i > 0 && LOWER_WORDS.has(w) ? w.toLowerCase() : w.charAt(0) + w.slice(1).toLowerCase(),
    )
    .join(' ');
}

/** Descreve a entidade de um lançamento (chave do alias, nome, tipo, se é linha de sistema). */
export function describeMerchant(description: string, entity: StatementEntity): MerchantDescriptor {
  const c = classifyNubankLine({ entity, description });
  const n = c.normalized;
  const base = { lineClass: c.lineClass } as const;

  if (NOMINAL_CLASSES.has(c.lineClass) && n.counterparty) {
    const key = `${PIX_MERCHANT_PREFIX}${n.counterparty}`;
    return {
      ...base,
      key,
      name: n.counterparty,
      displayName: titleCaseName(n.counterparty),
      channel: 'pix',
      systemLine: false,
      ...(n.docKind ? { docKind: n.docKind } : {}),
      ...inferMerchantKind(key, n.docKind),
    };
  }
  if ((c.lineClass === 'refund' || c.lineClass === 'iof') && n.ref) {
    const ref = normalizeDescription(n.ref).key;
    return {
      ...base,
      key: ref,
      name: ref,
      displayName: titleCaseName(ref),
      channel: 'card',
      systemLine: c.lineClass === 'iof',
      ...inferMerchantKind(ref),
    };
  }
  const system = SYSTEM_CLASSES.has(c.lineClass);
  return {
    ...base,
    key: n.key,
    name: n.key,
    displayName: titleCaseName(n.key),
    channel: entity === 'credit_card' ? 'card' : 'other',
    systemLine: system,
    ...inferMerchantKind(n.key),
  };
}

/** Chave estável do alias da entidade (ver `describeMerchant`). */
export function merchantKey(description: string, entity: StatementEntity): string {
  return describeMerchant(description, entity).key;
}
