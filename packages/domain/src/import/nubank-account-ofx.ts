import { type CivilDate, civilDate, civilDateAt, SAO_PAULO } from '../civil-date.ts';
import type { Cents } from '../money.ts';
import { periodFromAccountFileName } from './nubank-account-csv.ts';
import { parseBrlDot } from './parse-brl.ts';
import {
  type LedgerBalance,
  PARSE_LIMITS,
  type ParsedAccountStatement,
  type ParseLimits,
  type ParseWarning,
  preview,
  type RawEntry,
  StatementParseError,
} from './types.ts';

/**
 * OFX da conta corrente (OFX 1.x SGML ou 2.x XML), parser próprio e seguro:
 * - recusa `<!DOCTYPE`, `<!ENTITY` e qualquer outra declaração `<!…>` (exceto comentário): sem
 *   entidades externas (XXE) nem expansão de entidades;
 * - decodifica só as entidades básicas (`&amp;` `&lt;` `&gt;` `&quot;` `&apos;` `&#n;` `&#xn;`);
 * - limite de tamanho, de lançamentos e de profundidade;
 * - aceita elementos-folha com ou sem tag de fechamento (SGML).
 *
 * Campos: `DTPOSTED` → data civil em America/Sao_Paulo; `TRNAMT` (sinal já no sentido da conta);
 * `FITID` sem o sufixo `:reversal` → `externalId` (o original fica em `rawExternalId`);
 * `MEMO` (ou `NAME`) → descrição; `LEDGERBAL`/`DTASOF` → âncora de saldo.
 *
 * OFX de cartão (`CCSTMTRS`) é recusado por enquanto: a fatura vem do CSV.
 */

interface OfxNode {
  readonly name: string;
  readonly line: number;
  readonly children: OfxNode[];
  value?: string;
}

const MAX_DEPTH = 64;

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/g, (all, ent: string) => {
    switch (ent) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
    }
    const code = ent.startsWith('#x') ? Number.parseInt(ent.slice(2), 16) : Number(ent.slice(1));
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code)
      : all;
  });
}

const TOKEN_RE = /<!--[\s\S]*?-->|<(\/?)([A-Za-z][A-Za-z0-9._]*)\s*>|([^<]+)|(<)/g;

function buildTree(body: string, firstLine: number): OfxNode {
  const root: OfxNode = { name: '#root', line: firstLine, children: [] };
  const stack: OfxNode[] = [root];
  let line = firstLine;
  let fresh: OfxNode | null = null; // tag recém-aberta, ainda sem filhos nem valor
  let lastLeaf: OfxNode | null = null; // folha fechada implicitamente (absorve `</X>` seguinte)
  TOKEN_RE.lastIndex = 0;
  for (let m = TOKEN_RE.exec(body); m !== null; m = TOKEN_RE.exec(body)) {
    const tokenLine = line;
    for (const ch of m[0]) if (ch === '\n') line++;
    if (m[4] !== undefined) {
      throw new StatementParseError('MALFORMED_OFX', 'marcação inválida ("<" solto)', tokenLine);
    }
    if (m[0].startsWith('<!--')) continue;
    const text = m[3];
    if (text !== undefined) {
      if (text.trim() === '') continue;
      const top = stack[stack.length - 1];
      if (fresh && top === fresh) {
        fresh.value = decodeEntities(text.trim());
        stack.pop();
        lastLeaf = fresh;
        fresh = null;
        continue;
      }
      throw new StatementParseError(
        'MALFORMED_OFX',
        `texto fora de elemento: "${preview(text.trim())}"`,
        tokenLine,
      );
    }
    const closing = m[1] === '/';
    const name = (m[2] ?? '').toUpperCase();
    if (!closing) {
      if (stack.length > MAX_DEPTH) {
        throw new StatementParseError('MALFORMED_OFX', 'aninhamento profundo demais', tokenLine);
      }
      const node: OfxNode = { name, line: tokenLine, children: [] };
      stack[stack.length - 1]?.children.push(node);
      stack.push(node);
      fresh = node;
      lastLeaf = null;
      continue;
    }
    // Fechamento.
    if (lastLeaf && lastLeaf.name === name) {
      lastLeaf = null;
      continue;
    }
    lastLeaf = null;
    fresh = null;
    const at = stack.map((n) => n.name).lastIndexOf(name);
    if (at <= 0) {
      throw new StatementParseError('MALFORMED_OFX', `</${name}> sem abertura`, tokenLine);
    }
    stack.length = at; // fecha também folhas SGML vazias pendentes
  }
  return root;
}

function findAll(node: OfxNode, name: string, out: OfxNode[] = []): OfxNode[] {
  for (const c of node.children) {
    if (c.name === name) out.push(c);
    findAll(c, name, out);
  }
  return out;
}

const find = (node: OfxNode, name: string): OfxNode | undefined => findAll(node, name)[0];
/**
 * Valor da primeira folha `name` dentro de `node` (busca em profundidade). Profunda porque, no SGML,
 * uma folha vazia sem fechamento (`<MEMO>` seguido de `<FITID>`) aninha as irmãs seguintes.
 */
const leaf = (node: OfxNode, name: string): string | undefined =>
  findAll(node, name).find((c) => c.value !== undefined)?.value;

const OFX_DATE_RE =
  /^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(?:(\d{2})(?:\.\d{1,6})?)?)?\s*(?:\[\s*([+-]?\d{1,2}(?:\.\d{1,2})?)\s*(?::[^\]]*)?\])?$/;

/**
 * Data civil (America/Sao_Paulo) de um campo de data OFX.
 * - `20260901` → 2026-09-01;
 * - `20260901000000[-3:BRT]` → instante 03:00Z → 2026-09-01 em São Paulo;
 * - `20260901020000[0:GMT]` → 02:00Z → 2026-08-31 em São Paulo;
 * - com hora e sem fuso: usa a data como está **[a confirmar; a norma diz GMT, o Nubank sempre
 *   manda o fuso]**.
 */
export function parseOfxDate(s: string): CivilDate {
  const m = OFX_DATE_RE.exec(s.trim());
  if (!m) throw new RangeError(`Data OFX inválida: "${preview(s)}"`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const date = civilDate(y, mo, d); // valida (lança RangeError)
  if (m[4] === undefined || m[7] === undefined) return date;
  const hh = Number(m[4]);
  const mi = Number(m[5]);
  const ss = Number(m[6] ?? '0');
  if (hh > 23 || mi > 59 || ss > 60) throw new RangeError(`Hora OFX inválida: "${preview(s)}"`);
  const offsetMs = Math.round(Number(m[7]) * 3_600_000);
  const utc = new Date(0);
  utc.setUTCFullYear(y, mo - 1, d);
  utc.setUTCHours(hh, mi, Math.min(ss, 59), 0);
  return civilDateAt(new Date(utc.getTime() - offsetMs), SAO_PAULO);
}

/** `TRNAMT`/`BALAMT`: ponto decimal; vírgula decimal (permitida pela norma) também. */
function parseOfxAmount(s: string): Cents {
  const t = s.trim();
  return parseBrlDot(/^[-+]?\d+,\d{1,2}$/.test(t) ? t.replace(',', '.') : t);
}

const UNSAFE_RE = /<!(?!--)/;

export interface AccountOfxOptions extends ParseLimits {
  readonly fileName?: string;
}

export function parseNubankAccountOfx(
  content: string,
  opts: AccountOfxOptions = {},
): ParsedAccountStatement {
  const maxChars = opts.maxChars ?? PARSE_LIMITS.maxChars;
  const maxEntries = opts.maxEntries ?? PARSE_LIMITS.maxEntries;
  if (content.length > maxChars) {
    throw new StatementParseError('TOO_LARGE', `arquivo maior que ${maxChars} caracteres`);
  }
  if (UNSAFE_RE.test(content)) {
    throw new StatementParseError(
      'UNSAFE_OFX',
      'OFX com declaração <!DOCTYPE>/<!ENTITY> não é aceito',
    );
  }
  const start = content.search(/<OFX>/i);
  if (start < 0) throw new StatementParseError('MALFORMED_OFX', 'tag <OFX> não encontrada');
  const firstLine = content.slice(0, start).split('\n').length;
  const root = buildTree(content.slice(start), firstLine);

  if (find(root, 'CCSTMTRS')) {
    throw new StatementParseError(
      'UNSUPPORTED',
      'OFX de cartão ainda não é aceito; importe a fatura em CSV',
    );
  }
  const stmt = find(root, 'STMTRS');
  if (!stmt) throw new StatementParseError('MALFORMED_OFX', 'extrato bancário (STMTRS) ausente');

  const warnings: ParseWarning[] = [];
  const dateOf = (node: OfxNode, field: string, required: boolean): CivilDate | null => {
    const v = leaf(node, field);
    if (v === undefined || v === '') {
      if (required) {
        throw new StatementParseError('BAD_ROW', `${field} ausente`, node.line);
      }
      return null;
    }
    try {
      return parseOfxDate(v);
    } catch (e) {
      throw new StatementParseError('BAD_DATE', (e as Error).message, node.line);
    }
  };

  const trns = findAll(stmt, 'STMTTRN');
  if (trns.length > maxEntries) {
    throw new StatementParseError('TOO_MANY_LINES', `mais de ${maxEntries} lançamentos`);
  }
  const entries: RawEntry[] = trns.map((t, index) => {
    const date = dateOf(t, 'DTPOSTED', true) as CivilDate;
    const amt = leaf(t, 'TRNAMT');
    if (amt === undefined) throw new StatementParseError('BAD_ROW', 'TRNAMT ausente', t.line);
    let amountCents: Cents;
    try {
      amountCents = parseOfxAmount(amt);
    } catch (e) {
      throw new StatementParseError('BAD_AMOUNT', (e as Error).message, t.line);
    }
    const fitid = (leaf(t, 'FITID') ?? '').trim();
    if (fitid === '') throw new StatementParseError('BAD_ROW', 'FITID ausente', t.line);
    const externalId = fitid.replace(/:reversal$/i, '').toLowerCase();
    const description = (leaf(t, 'MEMO') ?? leaf(t, 'NAME') ?? '').replace(/\s+/gu, ' ').trim();
    const trnType = leaf(t, 'TRNTYPE');
    return {
      index,
      line: t.line,
      date,
      amountCents,
      description,
      externalId,
      ...(externalId !== fitid ? { rawExternalId: fitid } : {}),
      ...(trnType ? { trnType: trnType.toUpperCase() } : {}),
    };
  });

  const list = find(stmt, 'BANKTRANLIST');
  const dtStart = list ? dateOf(list, 'DTSTART', false) : null;
  const dtEnd = list ? dateOf(list, 'DTEND', false) : null;
  const period =
    dtStart && dtEnd && dtStart <= dtEnd
      ? { start: dtStart, end: dtEnd }
      : opts.fileName
        ? periodFromAccountFileName(opts.fileName)
        : null;

  let ledgerBalance: LedgerBalance | null = null;
  const lb = find(stmt, 'LEDGERBAL');
  if (lb) {
    const bal = leaf(lb, 'BALAMT');
    const asOf = dateOf(lb, 'DTASOF', false);
    if (bal !== undefined && asOf) {
      try {
        ledgerBalance = { date: asOf, cents: parseOfxAmount(bal) };
      } catch (e) {
        throw new StatementParseError('BAD_AMOUNT', (e as Error).message, lb.line);
      }
    } else {
      warnings.push({
        code: 'LEDGERBAL_INCOMPLETE',
        message: 'LEDGERBAL sem BALAMT ou DTASOF; saldo não ancorado',
        line: lb.line,
      });
    }
  }

  return { format: 'ofx', entity: 'checking', period, ledgerBalance, entries, warnings };
}
