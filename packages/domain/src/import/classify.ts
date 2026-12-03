import { type NormalizedDescription, normalizeDescription } from './normalize.ts';
import type { StatementEntity } from './types.ts';

/**
 * Natureza contábil (ADR 0012): só `regular` entra em gastos e receitas. `transfer` (pagamento de
 * fatura, Pix no crédito, limite convertido, reserva) e `debt_movement` (parcelamento de fatura)
 * nunca entram. Mesmos valores de `TransactionKind` nos contratos.
 */
export type LedgerKind = 'regular' | 'transfer' | 'debt_movement';

/** Dica de categoria de sistema (a categoria em si chega no Marco B). */
export type SystemHint =
  | 'pagamento_fatura'
  | 'pix_credito'
  | 'limite_convertido'
  | 'iof_internacional'
  | 'estorno'
  | 'parcelamento_fatura'
  | 'reserva';

/**
 * Rótulo estável da linha, gravado em `transactions.line_class` (ADR 0012). Sustenta a composição
 * da fatura antes das categorias.
 */
export type LineClass =
  // cartão
  | 'purchase'
  | 'refund'
  | 'iof'
  | 'invoice_payment'
  | 'pix_credit'
  | 'credit_limit_conversion'
  | 'invoice_installment'
  // conta
  | 'pix_credit_deposit'
  | 'pix_sent'
  | 'pix_received'
  | 'transfer_sent'
  | 'transfer_received'
  | 'account_credit'
  | 'reserve'
  | 'other';

export interface LineClassification {
  readonly lineClass: LineClass;
  readonly kind: LedgerKind;
  readonly systemHint?: SystemHint;
  /**
   * A linha precisa de decisão do Yuri antes de virar receita/despesa ("a classificar").
   * Ex.: "Crédito em conta" (pode ser a outra perna do limite convertido, cashback, devolução).
   */
  readonly needsReview: boolean;
  readonly normalized: NormalizedDescription;
}

export interface ClassifyInput {
  readonly entity: StatementEntity;
  /** Descrição bruta (com sufixo de parcela) ou já normalizada. */
  readonly description: string | NormalizedDescription;
}

type Rule = Omit<LineClassification, 'normalized' | 'needsReview'> & { needsReview?: boolean };

const CARD: Partial<Record<NormalizedDescription['kind'], Rule>> = {
  card_payment: { lineClass: 'invoice_payment', kind: 'transfer', systemHint: 'pagamento_fatura' },
  pix_credit: { lineClass: 'pix_credit', kind: 'transfer', systemHint: 'pix_credito' },
  credit_limit_conversion: {
    lineClass: 'credit_limit_conversion',
    kind: 'transfer',
    systemHint: 'limite_convertido',
  },
  iof: { lineClass: 'iof', kind: 'regular', systemHint: 'iof_internacional' },
  refund: { lineClass: 'refund', kind: 'regular', systemHint: 'estorno' },
  invoice_installment: {
    lineClass: 'invoice_installment',
    kind: 'debt_movement',
    systemHint: 'parcelamento_fatura',
  },
};

const ACCOUNT: Partial<Record<NormalizedDescription['kind'], Rule>> = {
  invoice_payment: {
    lineClass: 'invoice_payment',
    kind: 'transfer',
    systemHint: 'pagamento_fatura',
  },
  pix_credit_deposit: {
    lineClass: 'pix_credit_deposit',
    kind: 'transfer',
    systemHint: 'pix_credito',
  },
  pix_sent: { lineClass: 'pix_sent', kind: 'regular' },
  pix_received: { lineClass: 'pix_received', kind: 'regular' },
  transfer_sent: { lineClass: 'transfer_sent', kind: 'regular' },
  transfer_received: { lineClass: 'transfer_received', kind: 'regular' },
  account_credit: { lineClass: 'account_credit', kind: 'regular', needsReview: true },
  reserve_redemption: { lineClass: 'reserve', kind: 'transfer', systemHint: 'reserva' },
  reserve_deposit: { lineClass: 'reserve', kind: 'transfer', systemHint: 'reserva' },
  reserve_movement: { lineClass: 'reserve', kind: 'transfer', systemHint: 'reserva' },
};

/**
 * Classifica uma linha Nubank pela descrição e pela entidade do arquivo. Linha de um tipo que não
 * pertence à entidade (ex.: "Pagamento de fatura" num CSV de cartão) vira `purchase`/`other`
 * regular, nunca transferência por engano.
 *
 * | Entidade | Linha | lineClass | kind | systemHint |
 * |---|---|---|---|---|
 * | cartão | Pagamento recebido | invoice_payment | transfer | pagamento_fatura |
 * | cartão | Pix no Crédito - X | pix_credit | transfer | pix_credito |
 * | cartão | Limite convertido em saldo… | credit_limit_conversion | transfer | limite_convertido |
 * | cartão | IOF de "X" | iof | regular | iof_internacional |
 * | cartão | Estorno de "X" | refund | regular | estorno |
 * | cartão | Parcelamento de Fatura | invoice_installment | debt_movement | parcelamento_fatura |
 * | cartão | (outras) | purchase | regular | — |
 * | conta | Pagamento de fatura | invoice_payment | transfer | pagamento_fatura |
 * | conta | Valor adicionado na conta por cartão de crédito | pix_credit_deposit | transfer | pix_credito |
 * | conta | Resgate/Aplicação RDB, Dinheiro guardado/resgatado, (Aplicação/Resgate) Caixinha… | reserve | transfer | reserva |
 * | conta | Crédito em conta | account_credit | regular + needsReview | — |
 * | conta | Pix/transferência enviada/recebida | pix_sent… | regular | — |
 * | conta | (outras) | other | regular | — |
 */
export function classifyNubankLine(input: ClassifyInput): LineClassification {
  const normalized =
    typeof input.description === 'string'
      ? normalizeDescription(input.description)
      : input.description;
  const table = input.entity === 'credit_card' ? CARD : ACCOUNT;
  const rule = table[normalized.kind];
  if (rule) {
    return {
      lineClass: rule.lineClass,
      kind: rule.kind,
      ...(rule.systemHint ? { systemHint: rule.systemHint } : {}),
      needsReview: rule.needsReview ?? false,
      normalized,
    };
  }
  return {
    lineClass: input.entity === 'credit_card' ? 'purchase' : 'other',
    kind: 'regular',
    needsReview: false,
    normalized,
  };
}
