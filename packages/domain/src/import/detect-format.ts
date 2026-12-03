import type { CivilDate } from '../civil-date.ts';
import { normalizeHeaderName, parseCsv, stripBom } from './csv.ts';
import { parseNubankAccountCsv } from './nubank-account-csv.ts';
import { parseNubankAccountOfx } from './nubank-account-ofx.ts';
import { parseNubankCardCsv } from './nubank-card-csv.ts';
import {
  type ParsedStatement,
  type ParseLimits,
  type StatementFormat,
  StatementParseError,
} from './types.ts';

/**
 * Detecta o formato pelo **conteúdo**, nunca pela extensão:
 * - OFX: cabeçalho `OFXHEADER:` ou tag `<OFX>` nos primeiros 4 KiB;
 * - CSV do cartão: cabeçalho com `date`, `title`, `amount` (`category` opcional);
 * - CSV da conta: cabeçalho com `Data`, `Valor`, `Identificador`, `Descrição`.
 * Devolve `null` se não reconhecer.
 */
export function detectStatementFormat(content: string): StatementFormat | null {
  const s = stripBom(content).trimStart();
  const head = s.slice(0, 4096);
  if (/^OFXHEADER\s*:/i.test(head) || /<OFX>/i.test(head)) return 'ofx';
  const firstLineEnd = s.search(/\r?\n|\r/);
  const firstLine = firstLineEnd < 0 ? s : s.slice(0, firstLineEnd);
  let cols: Set<string>;
  try {
    cols = new Set((parseCsv(firstLine)[0]?.fields ?? []).map(normalizeHeaderName));
  } catch {
    return null;
  }
  const has = (...names: string[]) => names.every((n) => cols.has(n));
  if (has('date', 'title', 'amount')) return 'nubank_card_csv';
  if (has('data', 'valor', 'identificador', 'descricao')) return 'nubank_account_csv';
  return null;
}

export interface ParseStatementInput extends ParseLimits {
  readonly content: string;
  readonly fileName?: string;
  /** `auto` (padrão) detecta pelo conteúdo; um formato explícito precisa bater com o conteúdo. */
  readonly format?: 'auto' | StatementFormat;
  /** Só CSV do cartão: vencimento quando o nome do arquivo não traz. */
  readonly dueDate?: CivilDate;
}

/** Detecta (ou confere) o formato e chama o parser certo. Erros: `StatementParseError`. */
export function parseStatement(input: ParseStatementInput): ParsedStatement {
  if (input.content.trim() === '') throw new StatementParseError('EMPTY', 'arquivo vazio');
  const detected = detectStatementFormat(input.content);
  if (!detected) {
    throw new StatementParseError(
      'UNKNOWN_FORMAT',
      'formato não reconhecido: esperado CSV da fatura (date,title,amount), CSV da conta (Data,Valor,Identificador,Descrição) ou OFX',
    );
  }
  const requested = input.format ?? 'auto';
  if (requested !== 'auto' && requested !== detected) {
    throw new StatementParseError(
      'FORMAT_MISMATCH',
      `formato informado (${requested}) não bate com o conteúdo (${detected})`,
    );
  }
  const limits: ParseLimits = {
    ...(input.maxChars !== undefined ? { maxChars: input.maxChars } : {}),
    ...(input.maxEntries !== undefined ? { maxEntries: input.maxEntries } : {}),
  };
  const fileName = input.fileName !== undefined ? { fileName: input.fileName } : {};
  switch (detected) {
    case 'nubank_card_csv':
      return parseNubankCardCsv(input.content, {
        ...limits,
        ...fileName,
        ...(input.dueDate !== undefined ? { dueDate: input.dueDate } : {}),
      });
    case 'nubank_account_csv':
      return parseNubankAccountCsv(input.content, { ...limits, ...fileName });
    case 'ofx':
      return parseNubankAccountOfx(input.content, { ...limits, ...fileName });
  }
}
