import { StatementParseError } from './types.ts';

/**
 * CSV RFC 4180, separador vírgula:
 * - campo entre aspas pode conter vírgula, quebra de linha e aspas dobradas (`""` → `"`);
 * - BOM UTF-8 no início é ignorado; fim de linha CRLF, LF ou CR;
 * - a última linha pode ou não terminar com quebra; linhas totalmente vazias são ignoradas;
 * - aspas no meio de um campo sem aspas são literais (tolerância); texto depois da aspa de
 *   fechamento, ou aspa sem fechamento, é erro `MALFORMED_CSV` com a linha.
 */

export interface CsvRow {
  /** Linha física (1-based) onde o registro começa. */
  readonly line: number;
  readonly fields: readonly string[];
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function parseCsv(text: string): CsvRow[] {
  const s = stripBom(text);
  const rows: CsvRow[] = [];
  let fields: string[] = [];
  let field = '';
  let line = 1;
  let rowLine = 1;
  let i = 0;
  let quoted = false; // o campo atual começou com aspas
  let fieldStarted = false;

  const endField = () => {
    fields.push(field);
    field = '';
    quoted = false;
    fieldStarted = false;
  };
  const endRow = () => {
    endField();
    const empty = fields.length === 1 && fields[0] === '';
    if (!empty) rows.push({ line: rowLine, fields });
    fields = [];
  };

  while (i < s.length) {
    const ch = s[i];
    if (!fieldStarted && ch === '"') {
      quoted = true;
      fieldStarted = true;
      i++;
      // Lê até a aspa de fechamento.
      for (;;) {
        if (i >= s.length) {
          throw new StatementParseError('MALFORMED_CSV', 'aspas sem fechamento', rowLine);
        }
        const c = s[i];
        if (c === '"') {
          if (s[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        if (c === '\r' || c === '\n') {
          // Quebra dentro de aspas faz parte do campo; conta a linha física.
          if (c === '\r' && s[i + 1] === '\n') {
            field += '\r\n';
            i += 2;
          } else {
            field += c;
            i++;
          }
          line++;
          continue;
        }
        field += c;
        i++;
      }
      // Depois da aspa de fechamento só pode vir separador ou fim de linha.
      const next = s[i];
      if (next !== undefined && next !== ',' && next !== '\r' && next !== '\n') {
        throw new StatementParseError(
          'MALFORMED_CSV',
          'texto depois da aspa de fechamento de um campo',
          line,
        );
      }
      continue;
    }
    if (ch === ',') {
      endField();
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      endRow();
      i += ch === '\r' && s[i + 1] === '\n' ? 2 : 1;
      line++;
      rowLine = line;
      continue;
    }
    field += ch;
    fieldStarted = true;
    i++;
  }
  if (field !== '' || fields.length > 0 || quoted) endRow();
  return rows;
}

function needsQuotes(f: string): boolean {
  return /[",\r\n]/.test(f) || f.startsWith(' ') || f.endsWith(' ') || f === '';
}

/** Serializa linhas (aspas quando preciso, `"` dobrada, CRLF opcional). Inverso de `parseCsv`. */
export function serializeCsv(rows: readonly (readonly string[])[], eol = '\n'): string {
  return rows
    .map((r) => r.map((f) => (needsQuotes(f) ? `"${f.replaceAll('"', '""')}"` : f)).join(','))
    .join(eol);
}

/** Nome de coluna comparável: sem acento, minúsculo, sem espaços nas pontas. */
export function normalizeHeaderName(name: string): string {
  return name.normalize('NFKD').replace(/\p{M}/gu, '').trim().toLowerCase();
}

export interface CsvTable<C extends string> {
  /** Linhas de dados (sem o cabeçalho), com acesso por nome de coluna normalizado. */
  readonly rows: readonly { readonly line: number; readonly get: (col: C) => string }[];
  readonly columns: readonly string[];
}

/**
 * Lê o CSV e mapeia colunas pelo nome (nunca pela posição). `required` e `optional` usam o nome
 * normalizado (`normalizeHeaderName`). Coluna obrigatória ausente → `MISSING_COLUMN`; registro com
 * número de campos diferente do cabeçalho → `BAD_ROW`.
 */
export function readCsvTable<C extends string>(
  text: string,
  required: readonly C[],
  optional: readonly C[] = [],
): CsvTable<C> {
  const all = parseCsv(text);
  const header = all[0];
  if (!header) throw new StatementParseError('EMPTY', 'arquivo CSV vazio');
  const columns = header.fields.map(normalizeHeaderName);
  const index = new Map<string, number>();
  columns.forEach((c, i) => {
    if (!index.has(c)) index.set(c, i);
  });
  for (const col of required) {
    if (!index.has(col)) {
      throw new StatementParseError(
        'MISSING_COLUMN',
        `coluna obrigatória "${col}" ausente no cabeçalho`,
        header.line,
      );
    }
  }
  const known = new Set<string>([...required, ...optional]);
  const rows = all.slice(1).map((r) => {
    if (r.fields.length !== columns.length) {
      throw new StatementParseError(
        'BAD_ROW',
        `esperados ${columns.length} campos, encontrados ${r.fields.length}`,
        r.line,
      );
    }
    return {
      line: r.line,
      get: (col: C): string => {
        if (!known.has(col)) throw new Error(`coluna não declarada: ${col}`);
        const i = index.get(col);
        return i === undefined ? '' : (r.fields[i] ?? '');
      },
    };
  });
  return { rows, columns };
}
