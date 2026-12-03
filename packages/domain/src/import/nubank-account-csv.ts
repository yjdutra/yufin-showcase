import { type CivilDate, civilDate, isCivilDate } from '../civil-date.ts';
import { readCsvTable } from './csv.ts';
import { parseBrlAmount } from './parse-brl.ts';
import {
  PARSE_LIMITS,
  type ParsedAccountStatement,
  type ParseLimits,
  preview,
  type RawEntry,
  StatementParseError,
} from './types.ts';

/**
 * Extrato da conta Nubank em CSV (`Data,Valor,Identificador,Descrição`).
 *
 * - Colunas pelo nome (sem acento, minúsculas): `data`, `valor`, `identificador`, `descricao`.
 * - `Data` `DD/MM/AAAA`; `Valor` já no sentido da conta (ponto decimal; vírgula também aceita,
 *   decidida pelo próprio valor).
 * - `Identificador` vira `externalId` (minúsculas). **Não é único**: a entrada "Valor adicionado na
 *   conta por cartão de crédito" e o Pix enviado que ela financia compartilham o id. A chave de
 *   idempotência usa id + sinal + ordinal (ADR 0013).
 * - Não traz saldo; a âncora vem do OFX.
 */

const BR_DATE_RE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

/** `DD/MM/AAAA` → data civil; `null` se inválida (ex.: 29/02/2026, 31/04). */
export function parseBrDate(s: string): CivilDate | null {
  const m = BR_DATE_RE.exec(s.trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  return isCivilDate(iso) ? iso : null;
}

const PT_MONTHS = [
  'JAN',
  'FEV',
  'MAR',
  'ABR',
  'MAI',
  'JUN',
  'JUL',
  'AGO',
  'SET',
  'OUT',
  'NOV',
  'DEZ',
];
const ACCOUNT_FILE_RE =
  /(?:^|[\\/])NU_\d+_(\d{2})([A-Z]{3})(\d{4})_(\d{2})([A-Z]{3})(\d{4})(?:\s*\(\d+\))?\.(?:csv|ofx)$/i;

function ptDate(d: string, mon: string, y: string): CivilDate | null {
  const month = PT_MONTHS.indexOf(mon.toUpperCase()) + 1;
  if (month === 0) return null;
  try {
    return civilDate(Number(y), month, Number(d));
  } catch {
    return null;
  }
}

/** Período do nome `NU_<conta>_01SET2026_30SET2026.csv`; `null` se o nome não segue o padrão. */
export function periodFromAccountFileName(
  fileName: string,
): { start: CivilDate; end: CivilDate } | null {
  const m = ACCOUNT_FILE_RE.exec(fileName.trim());
  if (!m) return null;
  const start = ptDate(m[1] ?? '', m[2] ?? '', m[3] ?? '');
  const end = ptDate(m[4] ?? '', m[5] ?? '', m[6] ?? '');
  return start && end && start <= end ? { start, end } : null;
}

export interface AccountCsvOptions extends ParseLimits {
  readonly fileName?: string;
}

type Col = 'data' | 'valor' | 'identificador' | 'descricao';

export function parseNubankAccountCsv(
  content: string,
  opts: AccountCsvOptions = {},
): ParsedAccountStatement {
  const maxChars = opts.maxChars ?? PARSE_LIMITS.maxChars;
  const maxEntries = opts.maxEntries ?? PARSE_LIMITS.maxEntries;
  if (content.length > maxChars) {
    throw new StatementParseError('TOO_LARGE', `arquivo maior que ${maxChars} caracteres`);
  }
  const table = readCsvTable<Col>(content, ['data', 'valor', 'identificador', 'descricao']);
  if (table.rows.length > maxEntries) {
    throw new StatementParseError('TOO_MANY_LINES', `mais de ${maxEntries} lançamentos`);
  }
  const entries: RawEntry[] = table.rows.map((row, index) => {
    const rawDate = row.get('data');
    const date = parseBrDate(rawDate);
    if (!date) {
      throw new StatementParseError(
        'BAD_DATE',
        `data inválida "${preview(rawDate)}" (esperado DD/MM/AAAA)`,
        row.line,
      );
    }
    let amountCents: ReturnType<typeof parseBrlAmount>;
    try {
      amountCents = parseBrlAmount(row.get('valor'));
    } catch (e) {
      throw new StatementParseError('BAD_AMOUNT', (e as Error).message, row.line);
    }
    const externalId = row.get('identificador').trim().toLowerCase();
    if (externalId === '') {
      throw new StatementParseError('BAD_ROW', 'Identificador vazio', row.line);
    }
    const description = row.get('descricao').replace(/\s+/gu, ' ').trim();
    return {
      index,
      line: row.line,
      date,
      amountCents,
      description,
      externalId,
    };
  });
  return {
    format: 'nubank_account_csv',
    entity: 'checking',
    period: opts.fileName ? periodFromAccountFileName(opts.fileName) : null,
    ledgerBalance: null,
    entries,
    warnings: [],
  };
}
