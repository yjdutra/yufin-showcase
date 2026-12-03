import { isCivilDate, SAO_PAULO } from '@yufin/domain';

/**
 * Instantes no fuso America/Sao_Paulo e normalização de instantes vindos de fora (Pluggy).
 */

/** Instante do horário `hour:minute:second.ms` na data civil `date` em America/Sao_Paulo. */
export function zonedInstant(date: string, hour: number, minute = 0, second = 0, ms = 0): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, hour, minute, second, ms);
  // Offset do fuso naquele instante (duas iterações cobrem uma eventual mudança de horário).
  let at = guess - offsetMs(new Date(guess));
  at = guess - offsetMs(new Date(at));
  return new Date(at);
}

/** Diferença (ms) entre a hora local de São Paulo e UTC no instante dado. */
function offsetMs(instant: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: SAO_PAULO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const local = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return local - Math.floor(instant.getTime() / 1000) * 1000;
}

const INSTANT_RE =
  /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}(?::?\d{2})?)?)?$/i;

/**
 * Normaliza um instante de origem externa para ISO 8601 UTC (`…Z`), o formato de `InstantSchema`.
 * - Com fuso (`Z`, `±hh`, `±hhmm`, `±hh:mm`): respeitado.
 * - Data e hora sem fuso: hora local de São Paulo.
 * - Só data: 00:00 de São Paulo daquele dia (a data civil exibida é a mesma).
 * - Qualquer outra coisa (tipo errado, formato livre, data ou hora impossível): `null`.
 */
export function normalizeInstant(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 64) return null;
  const m = INSTANT_RE.exec(value.trim());
  if (!m) return null;
  const [, date, hh, mi, ss, frac, zone] = m as unknown as [
    string,
    string,
    string | undefined,
    string | undefined,
    string | undefined,
    string | undefined,
    string | undefined,
  ];
  // Ano < 1900 fica fora (o `Date.UTC` remapeia 0–99 para 19xx) e não é validade plausível.
  if (!isCivilDate(date) || Number(date.slice(0, 4)) < 1900) return null;
  if (hh === undefined) return zonedInstant(date, 0).toISOString();

  const hour = Number(hh);
  const minute = Number(mi);
  const second = ss === undefined ? 0 : Number(ss);
  const ms = frac === undefined ? 0 : Math.floor(Number(`0.${frac}`) * 1000);
  if (hour > 23 || minute > 59 || second > 59) return null;

  let at: Date;
  if (zone === undefined) {
    at = zonedInstant(date, hour, minute, second, ms);
  } else {
    const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
    let offsetMinutes = 0;
    if (zone.toUpperCase() !== 'Z') {
      const digits = zone.slice(1).replace(':', '');
      const oh = Number(digits.slice(0, 2));
      const om = digits.length > 2 ? Number(digits.slice(2, 4)) : 0;
      if (oh > 23 || om > 59) return null;
      offsetMinutes = (zone[0] === '-' ? -1 : 1) * (oh * 60 + om);
    }
    at = new Date(Date.UTC(y, mo - 1, d, hour, minute, second, ms) - offsetMinutes * 60_000);
  }
  if (Number.isNaN(at.getTime())) return null;
  const iso = at.toISOString();
  // Ano fora de 0000–9999 após o fuso sairia como `+0…`, que `InstantSchema` recusa.
  return /^\d{4}-/.test(iso) ? iso : null;
}
