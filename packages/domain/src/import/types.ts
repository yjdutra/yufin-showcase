import type { CivilDate } from '../civil-date.ts';
import type { Cents } from '../money.ts';

/**
 * Tipos estáveis da importação de extratos Nubank (Etapa 03).
 *
 * Convenção de sinal do domínio (ADR 0007): **positivo = entra dinheiro na entidade**.
 * - Conta corrente: crédito > 0, débito < 0 (o arquivo já vem nesse sentido).
 * - Cartão: compra/encargo < 0 (aumenta a dívida); pagamento/estorno > 0. O CSV do cartão vem
 *   invertido (positivo = compra) e o parser converte.
 *
 * Todo texto vindo do arquivo (`description`, `sourceCategory`) é **dado não confiável**.
 */

/** Formato do arquivo; mesmos valores de `ImportFormat` nos contratos. */
export type StatementFormat = 'nubank_card_csv' | 'nubank_account_csv' | 'ofx';

/** Entidade a que o extrato pertence; mesmos valores de `AccountKind` nos contratos. */
export type StatementEntity = 'checking' | 'credit_card';

/** Parcela `k/N` extraída do título (1 ≤ k ≤ N). */
export interface Installment {
  readonly number: number;
  readonly count: number;
}

/** Aviso não fatal; mesma forma de `ImportWarning` nos contratos. */
export interface ParseWarning {
  readonly code: string;
  readonly message: string;
  /** Linha física do arquivo (1 = primeira linha; no CSV é o cabeçalho). */
  readonly line?: number;
}

/** Um lançamento lido do arquivo, já na convenção de sinal do domínio. */
export interface RawEntry {
  /** Posição 0-based entre os lançamentos do arquivo (ordem original). */
  readonly index: number;
  /** Linha física no arquivo (CSV: 1 = cabeçalho; OFX: linha da tag `<STMTTRN>`). */
  readonly line: number;
  /** Data civil do lançamento como veio no arquivo (pode ser futura em fatura provisória). */
  readonly date: CivilDate;
  /** Centavos na convenção do domínio (positivo = entra na entidade). Nunca `-0`. */
  readonly amountCents: Cents;
  /** Texto original (trim nas pontas), com o sufixo de parcela. Dado não confiável. */
  readonly description: string;
  /**
   * Conta: "Identificador" do CSV ou FITID do OFX **sem** o sufixo `:reversal` (em minúsculas).
   * Não é único: a perna "Valor adicionado…" e o Pix enviado compartilham o mesmo id.
   * Cartão (CSV): ausente.
   */
  readonly externalId?: string;
  /** FITID original do OFX, quando difere de `externalId` (ex.: `<uuid>:reversal`). */
  readonly rawExternalId?: string;
  /** Parcela extraída do título (" - Parcela k/N" ou " - k/N"). */
  readonly installment?: Installment;
  /** Coluna `category` da variante antiga do CSV do cartão (dado não confiável). */
  readonly sourceCategory?: string;
  /** `TRNTYPE` do OFX (DEBIT, CREDIT…), só informativo. */
  readonly trnType?: string;
}

/** Fatura do cartão (CSV). Todas as linhas pertencem à fatura `dueDate`, nunca pela data da linha. */
export interface ParsedCardStatement {
  readonly format: 'nubank_card_csv';
  readonly entity: 'credit_card';
  /** Vencimento da fatura: do nome do arquivo (`Nubank_AAAA-MM-DD.csv`) ou informado. */
  readonly dueDate: CivilDate;
  readonly entries: readonly RawEntry[];
  readonly warnings: readonly ParseWarning[];
}

/** Saldo informado pelo banco (OFX `LEDGERBAL`): saldo ao fim do dia `date`, inclusive. */
export interface LedgerBalance {
  readonly date: CivilDate;
  readonly cents: Cents;
}

/** Extrato da conta corrente (CSV ou OFX). Arquivo de conta é aditivo (ADR 0013). */
export interface ParsedAccountStatement {
  readonly format: 'nubank_account_csv' | 'ofx';
  readonly entity: 'checking';
  /** Período coberto, quando o arquivo informa (OFX `DTSTART`/`DTEND`; nome `NU_…_01SET2026_30SET2026`). */
  readonly period: { readonly start: CivilDate; readonly end: CivilDate } | null;
  /** Só OFX: âncora de saldo. */
  readonly ledgerBalance: LedgerBalance | null;
  readonly entries: readonly RawEntry[];
  readonly warnings: readonly ParseWarning[];
}

export type ParsedStatement = ParsedCardStatement | ParsedAccountStatement;

/** Códigos de erro de parsing (o backend mapeia para 400/422 com `line`). */
export type StatementErrorCode =
  | 'EMPTY'
  | 'TOO_LARGE'
  | 'TOO_MANY_LINES'
  | 'UNKNOWN_FORMAT'
  | 'FORMAT_MISMATCH'
  | 'MISSING_COLUMN'
  | 'MALFORMED_CSV'
  | 'BAD_AMOUNT'
  | 'BAD_DATE'
  | 'BAD_ROW'
  | 'DUE_DATE_REQUIRED'
  | 'UNSAFE_OFX'
  | 'MALFORMED_OFX'
  | 'UNSUPPORTED';

/** Erro de parsing com código estável e linha (quando se aplica). A mensagem é em português. */
export class StatementParseError extends Error {
  readonly code: StatementErrorCode;
  readonly line: number | undefined;

  constructor(code: StatementErrorCode, message: string, line?: number) {
    super(line === undefined ? message : `Linha ${line}: ${message}`);
    this.name = 'StatementParseError';
    this.code = code;
    this.line = line;
  }
}

/** Limites padrão dos parsers (a API ainda aplica os seus: 512 KiB e 5 000 linhas). */
export const PARSE_LIMITS = {
  /** Caracteres por arquivo. */
  maxChars: 2 * 1024 * 1024,
  /** Lançamentos por arquivo. */
  maxEntries: 20_000,
} as const;

export interface ParseLimits {
  readonly maxChars?: number;
  readonly maxEntries?: number;
}

/** Trunca texto não confiável para mensagens de erro. */
export function preview(s: string, max = 40): string {
  const oneLine = s.replace(/[\r\n\t]+/g, ' ');
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}
