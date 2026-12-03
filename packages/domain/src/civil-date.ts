/**
 * Data civil (sem hora, sem fuso): string `YYYY-MM-DD` validada.
 *
 * - Calendário gregoriano proléptico; faixa suportada 0001-01-01 a 9999-12-31.
 * - Toda aritmética é feita sobre o "dia-época" inteiro (dias desde
 *   1970-01-01), sem `Date`, então não há horário de verão nem fuso
 *   envolvidos. O único ponto que toca fuso é `civilDateAt`.
 * - Como o formato tem largura fixa, a ordem lexicográfica da string é a
 *   ordem cronológica.
 */
export type CivilDate = string & { readonly __brand: 'CivilDate' };

export const SAO_PAULO = 'America/Sao_Paulo';

const MIN_YEAR = 1;
const MAX_YEAR = 9999;
const CIVIL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function isValidYmd(year: number, month: number, day: number): boolean {
  return (
    Number.isInteger(year) &&
    Number.isInteger(month) &&
    Number.isInteger(day) &&
    year >= MIN_YEAR &&
    year <= MAX_YEAR &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month)
  );
}

function format(year: number, month: number, day: number): CivilDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` as CivilDate;
}

/** Número de dias do mês (fevereiro considera ano bissexto). Lança `RangeError` para mês fora de 1..12 ou ano não inteiro. */
export function daysInMonth(year: number, month: number): number {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`daysInMonth: ano/mês inválido: ${String(year)}-${String(month)}`);
  }
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** Valida `YYYY-MM-DD` estrito (sem hora, sem espaços, com zeros à esquerda). Lança `RangeError` se inválida (ex.: 2026-02-29). */
export function parseCivilDate(s: string): CivilDate {
  const m = typeof s === 'string' ? CIVIL_DATE_RE.exec(s) : null;
  if (m) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (isValidYmd(year, month, day)) return s as CivilDate;
  }
  throw new RangeError(`Data civil inválida (esperado YYYY-MM-DD): ${String(s)}`);
}

export function isCivilDate(s: unknown): s is CivilDate {
  if (typeof s !== 'string') return false;
  const m = CIVIL_DATE_RE.exec(s);
  return m !== null && isValidYmd(Number(m[1]), Number(m[2]), Number(m[3]));
}

/** Monta uma data a partir de ano, mês (1..12) e dia. Lança `RangeError` se não existir. */
export function civilDate(y: number, m: number, d: number): CivilDate {
  if (!isValidYmd(y, m, d)) {
    throw new RangeError(`Data civil inexistente: ${String(y)}-${String(m)}-${String(d)}`);
  }
  return format(y, m, d);
}

export function toParts(d: CivilDate): { year: number; month: number; day: number } {
  const valid = parseCivilDate(d);
  return {
    year: Number(valid.slice(0, 4)),
    month: Number(valid.slice(5, 7)),
    day: Number(valid.slice(8, 10)),
  };
}

// --- dia-época (algoritmo days_from_civil / civil_from_days de H. Hinnant) ---

function toEpochDay(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = (month + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function fromEpochDay(epochDay: number): CivilDate {
  const z = epochDay + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  return civilDate(year, month, day);
}

function epochDayOf(d: CivilDate): number {
  const { year, month, day } = toParts(d);
  return toEpochDay(year, month, day);
}

function assertInteger(n: number, label: string): void {
  if (!Number.isSafeInteger(n)) {
    throw new RangeError(`${label}: esperado inteiro, recebido ${String(n)}`);
  }
}

/** Soma `n` dias corridos (negativo volta). Lança `RangeError` se sair da faixa 0001..9999. */
export function addDays(d: CivilDate, n: number): CivilDate {
  assertInteger(n, 'addDays(n)');
  return fromEpochDay(epochDayOf(d) + n);
}

/**
 * Soma `n` meses de calendário. Se o dia não existe no mês de destino, usa o
 * último dia do mês (clamp): 2026-01-31 + 1 = 2026-02-28; 2028-01-31 + 1 = 2028-02-29.
 *
 * Atenção: não é associativa com clamp. `addMonths(addMonths(31/01, 1), 1)` = 28/03,
 * mas `addMonths(31/01, 2)` = 31/03. Para séries mensais (parcelas), sempre some
 * `k` a partir da data-base, nunca encadeie.
 */
export function addMonths(d: CivilDate, n: number): CivilDate {
  assertInteger(n, 'addMonths(n)');
  const { year, month, day } = toParts(d);
  const index = year * 12 + (month - 1) + n;
  const y = Math.floor(index / 12);
  const m = index - y * 12 + 1;
  if (y < MIN_YEAR || y > MAX_YEAR) {
    throw new RangeError(`addMonths: resultado fora da faixa suportada (${y})`);
  }
  return civilDate(y, m, Math.min(day, daysInMonth(y, m)));
}

/** Diferença em dias corridos `a − b`. Positivo se `a` é depois de `b`; o sinal coincide com `compareCivil(a, b)`. */
export function diffDays(a: CivilDate, b: CivilDate): number {
  return epochDayOf(a) - epochDayOf(b);
}

export function compareCivil(a: CivilDate, b: CivilDate): -1 | 0 | 1 {
  const va = parseCivilDate(a);
  const vb = parseCivilDate(b);
  return va < vb ? -1 : va > vb ? 1 : 0;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatterCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      era: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    formatterCache.set(timeZone, f);
  }
  return f;
}

/**
 * Data civil de um instante num fuso (padrão `America/Sao_Paulo`), via Intl.
 * Ex.: 2026-10-01T02:59:59Z → 2026-09-30 em São Paulo (UTC−3).
 * Lança `RangeError` para `Date` inválida ou fuso desconhecido.
 */
export function civilDateAt(instant: Date, timeZone: string = SAO_PAULO): CivilDate {
  if (!(instant instanceof Date) || Number.isNaN(instant.getTime())) {
    throw new RangeError('civilDateAt: instante inválido');
  }
  const parts = formatterFor(timeZone).formatToParts(instant);
  // Anos antes de Cristo sairiam como ano positivo; a faixa suportada é só d.C.
  if (parts.find((p) => p.type === 'era')?.value !== 'AD') {
    throw new RangeError('civilDateAt: instante fora da faixa suportada');
  }
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((p) => p.type === type);
    if (!part) throw new RangeError(`civilDateAt: parte "${type}" ausente`);
    return Number(part.value);
  };
  return civilDate(get('year'), get('month'), get('day'));
}
