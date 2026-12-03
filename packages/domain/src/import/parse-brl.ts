import { type Cents, cents } from '../money.ts';

/**
 * Conversão de valores em reais (texto) para centavos inteiros, sem `parseFloat`.
 *
 * Dois formatos, cada um com o separador decimal conhecido (nunca adivinhado):
 * - **vírgula** (CSV do cartão 2026): `"94,59"`, `"1.234,56"`, `"- 6.543,21"` (espaço depois do
 *   sinal), `"-0,01"`. Exige exatamente 2 casas; milhar com ponto em grupos de 3 ou sem milhar.
 * - **ponto** (CSV da conta, OFX, CSV antigo do cartão): `"-4321.09"`, `"6500.00"`, `"1.5"`,
 *   `"-50"`. Até 2 casas; sem separador de milhar.
 *
 * Resultado nunca é `-0` (`"- 0,00"` → 0). Fora da faixa de inteiros seguros → erro.
 * Erros são `RangeError` com o texto (truncado) e o motivo.
 */

// Sinal opcional (hífen ou U+2212), espaços opcionais depois do sinal.
const COMMA_RE = /^([-−+]?)\s*(0|[1-9]\d*|[1-9]\d{0,2}(?:\.\d{3})+),(\d{2})$/;
const DOT_RE = /^([-−+]?)\s*(\d+)(?:\.(\d{1,2}))?$/;
const MAX = BigInt(Number.MAX_SAFE_INTEGER);

function fail(input: string, why: string): never {
  const shown = input.length > 40 ? `${input.slice(0, 40)}…` : input;
  throw new RangeError(`Valor em reais inválido "${shown}": ${why}`);
}

function toCents(input: string, sign: string, intPart: string, frac: string): Cents {
  const abs = BigInt(intPart) * 100n + BigInt(frac.padEnd(2, '0'));
  if (abs > MAX) fail(input, 'fora da faixa suportada');
  const n = Number(abs);
  return cents(sign === '-' || sign === '−' ? -n : n);
}

/** Formato com vírgula decimal (`"1.234,56"`, `"- 385,58"`). */
export function parseBrlComma(input: string): Cents {
  if (typeof input !== 'string') fail(String(input), 'não é texto');
  const s = input.trim();
  if (s === '') fail(input, 'vazio');
  const m = COMMA_RE.exec(s);
  if (!m) {
    fail(
      input,
      s.includes(',')
        ? 'esperado 0,00 com exatamente 2 casas e milhar em grupos de 3'
        : 'formato com vírgula decimal sem a vírgula',
    );
  }
  return toCents(input, m[1] ?? '', (m[2] ?? '0').replaceAll('.', ''), m[3] ?? '00');
}

/** Formato com ponto decimal (`"-4321.09"`, `"6500.00"`, `"-50"`). */
export function parseBrlDot(input: string): Cents {
  if (typeof input !== 'string') fail(String(input), 'não é texto');
  const s = input.trim();
  if (s === '') fail(input, 'vazio');
  const m = DOT_RE.exec(s);
  if (!m) {
    fail(
      input,
      s.includes(',')
        ? 'vírgula não é aceita no formato com ponto decimal'
        : 'esperado número com até 2 casas após o ponto',
    );
  }
  return toCents(input, m[1] ?? '', m[2] ?? '0', m[3] ?? '');
}

/**
 * Escolhe o formato pelo próprio valor, sem ambiguidade: se tem vírgula é o formato com vírgula
 * decimal; senão, ponto decimal. `"1.234"` cai no formato ponto e é rejeitado (3 casas), em vez de
 * ser lido como mil duzentos e trinta e quatro.
 */
export function parseBrlAmount(input: string): Cents {
  return typeof input === 'string' && input.includes(',')
    ? parseBrlComma(input)
    : parseBrlDot(input);
}

function splitAbs(c: Cents): { negative: boolean; int: string; frac: string } {
  const big = BigInt(c);
  const negative = big < 0n;
  const abs = negative ? -big : big;
  return {
    negative,
    int: (abs / 100n).toString(),
    frac: (abs % 100n).toString().padStart(2, '0'),
  };
}

/** Formata como o CSV do cartão: `"1.234,56"`, `"- 385,58"`. Inverso de `parseBrlComma`. */
export function formatBrlComma(c: Cents): string {
  const { negative, int, frac } = splitAbs(cents(c));
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negative ? '- ' : ''}${grouped},${frac}`;
}

/** Formata como o CSV da conta/OFX: `"-4321.09"`. Inverso de `parseBrlDot`. */
export function formatBrlDot(c: Cents): string {
  const { negative, int, frac } = splitAbs(cents(c));
  return `${negative ? '-' : ''}${int}.${frac}`;
}
