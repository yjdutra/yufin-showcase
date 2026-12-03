import { type CivilDate, isCivilDate, parseCivilDate } from '../civil-date.ts';
import { negateCents } from '../money.ts';
import { readCsvTable } from './csv.ts';
import { splitInstallmentSuffix } from './normalize.ts';
import { parseBrlAmount } from './parse-brl.ts';
import {
  PARSE_LIMITS,
  type ParsedCardStatement,
  type ParseLimits,
  type ParseWarning,
  preview,
  type RawEntry,
  StatementParseError,
} from './types.ts';

/**
 * Fatura do cartão Nubank em CSV (`date,title,amount`, ou a variante antiga com `category`).
 *
 * - Colunas pelo nome, não pela posição.
 * - `date` ISO `AAAA-MM-DD` (pode ser futura nas faturas provisórias).
 * - `amount` no formato com vírgula (`"1.234,56"`, `"- 385,58"`) ou com ponto (`152.37`); o
 *   formato é decidido pelo próprio valor (ver `parseBrlAmount`).
 * - **Sinal invertido**: no arquivo positivo = compra; no domínio a compra é negativa.
 * - A fatura vem do nome do arquivo (`Nubank_AAAA-MM-DD.csv` = vencimento, tolera " (1)") ou de
 *   `dueDate` explícito; nunca da data das linhas.
 */

const FILE_DUE_RE = /(?:^|[\\/])Nubank_(\d{4}-\d{2}-\d{2})(?:\s*\(\d+\))?\.csv$/i;

/** Vencimento a partir do nome do arquivo (`Nubank_2026-09-08.csv`, `Nubank_2026-09-08 (1).csv`). */
export function dueDateFromFileName(fileName: string): CivilDate | null {
  const m = FILE_DUE_RE.exec(fileName.trim());
  const d = m?.[1];
  return d !== undefined && isCivilDate(d) ? d : null;
}

export interface CardCsvOptions extends ParseLimits {
  readonly fileName?: string;
  /** Vence o nome do arquivo quando informado (aviso se divergirem). */
  readonly dueDate?: CivilDate;
}

type Col = 'date' | 'title' | 'amount' | 'category';

export function parseNubankCardCsv(
  content: string,
  opts: CardCsvOptions = {},
): ParsedCardStatement {
  const maxChars = opts.maxChars ?? PARSE_LIMITS.maxChars;
  const maxEntries = opts.maxEntries ?? PARSE_LIMITS.maxEntries;
  if (content.length > maxChars) {
    throw new StatementParseError('TOO_LARGE', `arquivo maior que ${maxChars} caracteres`);
  }
  const warnings: ParseWarning[] = [];
  const fromName = opts.fileName ? dueDateFromFileName(opts.fileName) : null;
  let dueDate: CivilDate;
  if (opts.dueDate !== undefined) {
    dueDate = parseCivilDate(opts.dueDate);
    if (fromName && fromName !== dueDate) {
      warnings.push({
        code: 'DUE_DATE_OVERRIDE',
        message: `vencimento informado (${dueDate}) difere do nome do arquivo (${fromName}); vale o informado`,
      });
    }
  } else if (fromName) {
    dueDate = fromName;
  } else {
    throw new StatementParseError(
      'DUE_DATE_REQUIRED',
      'não deu para saber a fatura: o nome do arquivo não segue Nubank_AAAA-MM-DD.csv; informe o vencimento (dueDate)',
    );
  }

  const table = readCsvTable<Col>(content, ['date', 'title', 'amount'], ['category']);
  const hasCategory = table.columns.includes('category');
  if (table.rows.length > maxEntries) {
    throw new StatementParseError('TOO_MANY_LINES', `mais de ${maxEntries} lançamentos`);
  }

  const entries: RawEntry[] = table.rows.map((row, index) => {
    const rawDate = row.get('date').trim();
    if (!isCivilDate(rawDate)) {
      throw new StatementParseError(
        'BAD_DATE',
        `data inválida "${preview(rawDate)}" (esperado AAAA-MM-DD)`,
        row.line,
      );
    }
    let fileCents: ReturnType<typeof parseBrlAmount>;
    try {
      fileCents = parseBrlAmount(row.get('amount'));
    } catch (e) {
      throw new StatementParseError('BAD_AMOUNT', (e as Error).message, row.line);
    }
    const description = row.get('title').replace(/\s+/gu, ' ').trim();
    const { installment } = splitInstallmentSuffix(description);
    const category = hasCategory ? row.get('category').trim() : '';
    return {
      index,
      line: row.line,
      date: rawDate,
      amountCents: negateCents(fileCents),
      description,
      ...(installment ? { installment } : {}),
      ...(category !== '' ? { sourceCategory: category } : {}),
    };
  });

  return { format: 'nubank_card_csv', entity: 'credit_card', dueDate, entries, warnings };
}
