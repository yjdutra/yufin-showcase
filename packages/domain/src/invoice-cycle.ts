import {
  addDays,
  addMonths,
  type CivilDate,
  civilDate,
  daysInMonth,
  parseCivilDate,
  toParts,
} from './civil-date.ts';

/**
 * Ciclo da fatura do cartão: estratégia configurável por cartão, numa função única.
 *
 * - `calendarMonth` (confirmada nos extratos do Yuri, vencimento dia 08): a fatura que vence no
 *   mês M+1 cobre o **mês civil M inteiro, do dia 1 ao último dia** (31, 30, 28 ou 29). Fecha no
 *   último dia do mês; o novo ciclo começa no dia 01.
 * - `dueMinusDays(n)` (regra publicada pelo Nubank): fecha `n` dias corridos antes do vencimento,
 *   e a compra feita **no dia do fechamento** já entra na fatura seguinte. Período = [fechamento
 *   anterior, fechamento − 1]. Com vencimento dia 08 e n = 7, o fechamento é o dia 01 e o período
 *   é exatamente o mês civil anterior: as duas estratégias coincidem (testado de 2026 a 2030).
 *
 * Na importação a fatura vem do arquivo (nome `Nubank_AAAA-MM-DD.csv`), não daqui. Esta função
 * vale para a fatura aberta, lançamentos manuais e projeções.
 */
export type InvoiceCycleConfig =
  | { readonly strategy: 'calendarMonth'; readonly dueDay: number }
  | {
      readonly strategy: 'dueMinusDays';
      readonly dueDay: number;
      readonly closingOffsetDays: number;
    };

/** Configuração confirmada do cartão do Yuri (extratos reais de 2026). */
export const DEFAULT_CARD_CYCLE: InvoiceCycleConfig = { strategy: 'calendarMonth', dueDay: 8 };

/**
 * Configuração inicial de um cartão criado na 1ª importação de fatura: `calendarMonth` com o dia do
 * vencimento do arquivo (limitado a 28). Para o Yuri dá `DEFAULT_CARD_CYCLE` (dia 08).
 */
export function defaultCardCycleFor(dueDate: CivilDate): InvoiceCycleConfig {
  const { day } = toParts(parseCivilDate(dueDate));
  return { strategy: 'calendarMonth', dueDay: Math.min(day, 28) };
}

/** Fatura: vencimento e período de compras (inclusivo nas duas pontas). */
export interface InvoicePeriod {
  readonly dueDate: CivilDate;
  readonly periodStart: CivilDate;
  readonly periodEnd: CivilDate;
}

function validate(config: InvoiceCycleConfig): void {
  const { dueDay } = config;
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) {
    throw new RangeError(`Dia de vencimento inválido (1–28): ${String(dueDay)}`);
  }
  if (config.strategy === 'dueMinusDays') {
    const n = config.closingOffsetDays;
    if (!Number.isInteger(n) || n < 1 || n > 20) {
      throw new RangeError(`Dias entre fechamento e vencimento inválidos (1–20): ${String(n)}`);
    }
  } else if (config.strategy !== 'calendarMonth') {
    throw new RangeError(
      `Estratégia de ciclo desconhecida: ${String((config as { strategy: unknown }).strategy)}`,
    );
  }
}

function monthStart(d: CivilDate): CivilDate {
  const { year, month } = toParts(d);
  return civilDate(year, month, 1);
}

function monthEnd(d: CivilDate): CivilDate {
  const { year, month } = toParts(d);
  return civilDate(year, month, daysInMonth(year, month));
}

function dueInMonthOf(d: CivilDate, dueDay: number): CivilDate {
  const { year, month } = toParts(d);
  return civilDate(year, month, dueDay);
}

/** Período da fatura que vence em `dueDate` (o dia do vencimento vem do arquivo; não precisa ser `dueDay`). */
export function invoicePeriodForDue(dueDate: CivilDate, config: InvoiceCycleConfig): InvoicePeriod {
  validate(config);
  const due = parseCivilDate(dueDate);
  const prevMonth = addMonths(monthStart(due), -1);
  if (config.strategy === 'calendarMonth') {
    return { dueDate: due, periodStart: prevMonth, periodEnd: monthEnd(prevMonth) };
  }
  const n = config.closingOffsetDays;
  const closing = addDays(due, -n);
  const prevClosing = addDays(addMonths(due, -1), -n);
  return { dueDate: due, periodStart: prevClosing, periodEnd: addDays(closing, -1) };
}

/** Fatura em que cai uma compra feita em `date`. */
export function invoiceCycleFor(date: CivilDate, config: InvoiceCycleConfig): InvoicePeriod {
  validate(config);
  const d = parseCivilDate(date);
  if (config.strategy === 'calendarMonth') {
    const nextMonth = addMonths(monthStart(d), 1);
    return {
      dueDate: dueInMonthOf(nextMonth, config.dueDay),
      periodStart: monthStart(d),
      periodEnd: monthEnd(d),
    };
  }
  // O vencimento procurado está entre o mês anterior e dois meses depois.
  const base = monthStart(d);
  for (let k = -1; k <= 2; k++) {
    const due = dueInMonthOf(addMonths(base, k), config.dueDay);
    const p = invoicePeriodForDue(due, config);
    if (d >= p.periodStart && d <= p.periodEnd) return p;
  }
  /* c8 ignore next */
  throw new Error('invoiceCycleFor: ciclo não encontrado (inalcançável)');
}
