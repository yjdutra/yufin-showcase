// Formatação pt-BR para a apresentação (design-system §2.3). Valores chegam em centavos inteiros e
// só viram reais aqui; datas civis (`YYYY-MM-DD`) nunca passam por `Date` com fuso local, para não
// "andar" um dia. Instantes técnicos (ISO com offset) são exibidos no fuso de São Paulo.

export const TIME_ZONE = 'America/Sao_Paulo';

/** Sinal de menos tipográfico (U+2212). O `Intl` devolve hífen. */
export const MINUS = '−';

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const integer = new Intl.NumberFormat('pt-BR');

/** Magnitude em BRL, sem sinal: `R$ 1.234,56`. */
export function formatMoney(cents: number): string {
  return brl.format(Math.abs(cents) / 100);
}

/** Com sinal: `−R$ 89,90` / `+R$ 6.500,00` / `R$ 0,00`. */
export function formatSignedMoney(cents: number): string {
  if (cents === 0) return formatMoney(0);
  return `${cents < 0 ? MINUS : '+'}${formatMoney(cents)}`;
}

/** Sinal só quando negativo (saldo da conta): `R$ 1.234,56` / `−R$ 12,00`. */
export function formatMoneyNegativeOnly(cents: number): string {
  return cents < 0 ? `${MINUS}${formatMoney(cents)}` : formatMoney(cents);
}

export function formatCount(n: number): string {
  return integer.format(n);
}

const brlCompact = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** Eixo de gráfico, sem centavos: `R$ 6 mil`, `R$ 12,5 mil`, `R$ 0` (design-system §2.3). */
export function formatMoneyCompact(cents: number): string {
  const text = brlCompact.format(Math.abs(cents) / 100);
  return cents < 0 ? `${MINUS}${text}` : text;
}

const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 0 });
const percentFine = new Intl.NumberFormat('pt-BR', {
  style: 'percent',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Parte do todo: `39%`; abaixo de 0,5% vira `<1%` (lista de categorias). */
export function formatShare(part: number, whole: number): string {
  if (whole <= 0) return '';
  const ratio = part / whole;
  if (ratio > 0 && ratio < 0.005) return '<1%';
  return percent.format(ratio);
}

/** Pontos-base (1% = 100) com uma casa: `11,2%`. */
export function formatBps(bps: number): string {
  return percentFine.format(bps / 10_000);
}

/** Quantidade com o substantivo no singular ou plural: `1 lançamento`, `1.204 lançamentos`. */
export function plural(n: number, one: string, many: string): string {
  return `${formatCount(n)} ${n === 1 ? one : many}`;
}

// ---------------------------------------------------------------------------------------------
// Datas civis

export interface CivilParts {
  year: number;
  month: number;
  day: number;
}

export function parseCivil(date: string): CivilParts {
  const [y, m, d] = date.split('-').map(Number);
  return { year: y ?? 0, month: m ?? 1, day: d ?? 1 };
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** `30/09` */
export function formatDayMonth(date: string): string {
  const { month, day } = parseCivil(date);
  return `${pad2(day)}/${pad2(month)}`;
}

/** `08/10/2026` */
export function formatFullDate(date: string): string {
  const { year, month, day } = parseCivil(date);
  return `${pad2(day)}/${pad2(month)}/${year}`;
}

/** `dd/mm`, ou `dd/mm/aaaa` quando o ano não é o corrente. */
export function formatShortDate(date: string, today: string = todayCivil()): string {
  return parseCivil(date).year === parseCivil(today).year
    ? formatDayMonth(date)
    : formatFullDate(date);
}

const MONTHS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const;

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `setembro` (minúsculo, para meio de frase). */
export function monthName(month: number): string {
  return MONTHS[month - 1] ?? '';
}

/** `Ter, 30 de set` (cabeçalho de dia nos cards do celular). */
export function formatDayHeading(date: string): string {
  const { year, month, day } = parseCivil(date);
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()] ?? '';
  return `${weekday}, ${day} de ${monthName(month).slice(0, 3)}`;
}

/** Data civil de hoje em São Paulo (`YYYY-MM-DD`). */
export function todayCivil(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(now);
}

/** Dias civis entre duas datas (`b − a`). */
export function daysBetween(a: string, b: string): number {
  const pa = parseCivil(a);
  const pb = parseCivil(b);
  return Math.round(
    (Date.UTC(pb.year, pb.month - 1, pb.day) - Date.UTC(pa.year, pa.month - 1, pa.day)) /
      86_400_000,
  );
}

/** Data civil + `days` dias (aritmética em UTC, sem fuso). */
export function addDays(date: string, days: number): string {
  const { year, month, day } = parseCivil(date);
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

// ---------------------------------------------------------------------------------------------
// Mês (`AAAA-MM`)

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const index = (y ?? 0) * 12 + ((m ?? 1) - 1) + delta;
  return `${Math.floor(index / 12)}-${pad2((index % 12) + 1)}`;
}

/** Primeiro e último dia civil do mês. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y ?? 0, m ?? 1, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${pad2(last)}` };
}

/** `Setembro de 2026` */
export function formatMonthLong(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${capitalize(monthName(m ?? 1))} de ${y}`;
}

/** `setembro de 2026` (meio de frase). */
export function formatMonthInline(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${monthName(m ?? 1)} de ${y}`;
}

/** `set` (eixo de gráfico). */
export function formatMonthAxis(month: string): string {
  return monthName(Number(month.slice(5))).slice(0, 3);
}

/** `agosto` (mês sem ano, meio de frase). */
export function monthNameOf(month: string): string {
  return monthName(Number(month.slice(5)));
}

/** `Set 2026` (seletor abaixo de 768 px). */
export function formatMonthShort(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${capitalize(monthName(m ?? 1).slice(0, 3))} ${y}`;
}

/**
 * Mês padrão sem `?mes` (docs/ux/telas/shell.md, "Mês na URL"): o corrente, a menos que o
 * lançamento mais recente seja de antes dele; aí, o mês desse lançamento.
 */
export function defaultMonth(
  lastTransactionDates: (string | null)[],
  today = todayCivil(),
): string {
  const current = monthOf(today);
  const latest = lastTransactionDates
    .filter((d): d is string => d !== null)
    .reduce<string | null>((max, d) => (max === null || d > max ? d : max), null);
  if (latest === null || monthOf(latest) >= current) return current;
  return monthOf(latest);
}

// ---------------------------------------------------------------------------------------------
// Instantes (ISO com offset), exibidos em São Paulo

const instantDay = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE });
const instantDayMonth = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
});
const instantTime = new Intl.DateTimeFormat('pt-BR', {
  timeZone: TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
});

/** Data civil (São Paulo) de um instante. */
export function civilDateOfInstant(iso: string): string {
  return instantDay.format(new Date(iso));
}

/** `30/09, 14:32` */
export function formatInstant(iso: string): string {
  const date = new Date(iso);
  return `${instantDayMonth.format(date)}, ${instantTime.format(date)}`;
}

/** "hoje, 14:32" · "ontem, 21:10" · "em 30/09" (linha "Atualizado …"). */
export function formatUpdatedAt(iso: string, today = todayCivil()): string {
  const date = new Date(iso);
  const day = instantDay.format(date);
  const diff = daysBetween(day, today);
  if (diff === 0) return `hoje, ${instantTime.format(date)}`;
  if (diff === 1) return `ontem, ${instantTime.format(date)}`;
  return `em ${instantDayMonth.format(date)}`;
}

/**
 * Instante relativo a hoje (São Paulo), com hora: `hoje às 13:02`, `ontem às 13:02`,
 * `amanhã às 07:00`, `em 28/09 às 13:02`.
 */
export function formatInstantRelative(iso: string, today = todayCivil()): string {
  const date = new Date(iso);
  const diff = daysBetween(instantDay.format(date), today);
  const time = instantTime.format(date);
  if (diff === 0) return `hoje às ${time}`;
  if (diff === 1) return `ontem às ${time}`;
  if (diff === -1) return `amanhã às ${time}`;
  return `em ${instantDayMonth.format(date)} às ${time}`;
}

/** `13:02` (São Paulo). */
export function formatInstantTime(iso: string): string {
  return instantTime.format(new Date(iso));
}

// ---------------------------------------------------------------------------------------------
// Faturas

/** Nome pelo mês do vencimento: `outubro`, ou `dezembro de 2025` fora do ano corrente. */
export function invoiceMonthLabel(dueDate: string, today = todayCivil()): string {
  const { year, month } = parseCivil(dueDate);
  const name = monthName(month);
  return year === parseCivil(today).year ? name : `${name} de ${year}`;
}

/** `Outubro` / `Dezembro de 2025`. */
export function invoiceTitleMonth(dueDate: string, today = todayCivil()): string {
  return capitalize(invoiceMonthLabel(dueDate, today));
}
