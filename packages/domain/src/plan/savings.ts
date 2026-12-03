import { parseCivilDate } from '../civil-date.ts';
import { formatBrlComma } from '../import/parse-brl.ts';
import { cents } from '../money.ts';
import { lastMonths, monthOf } from '../reports/monthly-summary.ts';
import { shiftMonth } from './months.ts';

/**
 * Meta de guardar (Caixinha do Nubank) com marcos (etapa 04, ADR 0016).
 *
 * - **Fluxo da reserva:** linha `lineClass = 'reserve'` da conta corrente, no sinal da Caixinha:
 *   positivo = guardou (saiu da conta), negativo = resgatou. `reserveFlowCents` converte o valor
 *   da conta (sinal do domínio) para esse sinal.
 * - **Saldo** = snapshot + Σ fluxos com data **depois** da data do snapshot (o snapshot é o saldo
 *   ao fim do dia, como o `LEDGERBAL` do OFX: fluxos do mesmo dia já estão nele) **[a confirmar]**.
 *   Sem snapshot, saldo = Σ de todos os fluxos. Fluxos depois de `today` são ignorados no saldo.
 *   O rendimento só entra quando chega um novo snapshot.
 * - **Média mensal** = Σ fluxos dos últimos 3 meses fechados (antes do mês de `today`) ÷ 3,
 *   arredondada ao centavo (meio para longe do zero). Mês sem fluxo conta como zero. Usa todos os
 *   fluxos, antes ou depois do snapshot (mede o hábito, não o saldo).
 * - **Previsão (ETA):** com média > 0, faltam ⌈falta ÷ média⌉ meses contados a partir do mês
 *   corrente (conservador: o mês corrente não conta como mês cheio). Média ≤ 0 → sem previsão
 *   (`null`); mais de 600 meses → `null`. Meta já atingida → o mês corrente.
 * - **Previsão do próximo marco:** mesma regra, com a falta do marco no lugar da falta da meta.
 */

export interface SavingsMilestone {
  readonly cents: number;
  readonly label: string;
}

export interface SavingsFlow {
  /** Data civil `AAAA-MM-DD`. */
  readonly date: string;
  /** Positivo = guardou na Caixinha; negativo = resgatou. */
  readonly cents: number;
}

export interface SavingsProgressInput {
  /** Último saldo informado (ex.: "minha caixinha tem R$ X"); `null` se nunca informado. */
  readonly snapshot: { readonly date: string; readonly cents: number } | null;
  readonly flows: readonly SavingsFlow[];
  readonly targetCents: number;
  readonly milestones: readonly SavingsMilestone[];
  /** Hoje, data civil em America/Sao_Paulo. */
  readonly today: string;
}

export interface SavingsProgress {
  readonly balanceCents: number;
  /** max(0, saldo) ÷ meta (pode passar de 1). Meta zero = 1. Não é dinheiro. */
  readonly ratio: number;
  /** max(0, meta − saldo). */
  readonly missingCents: number;
  /** Marcos com valor ≤ saldo, em ordem crescente. */
  readonly reached: SavingsMilestone[];
  /**
   * Menor marco ainda não alcançado, com quanto falta e o `AAAA-MM` previsto para alcançá-lo
   * (mesma regra da meta; `null` = sem previsão).
   */
  readonly next:
    | (SavingsMilestone & { readonly missingCents: number; readonly etaMonth: string | null })
    | null;
  /** Média líquida guardada nos últimos 3 meses fechados. */
  readonly monthlyAverageCents: number;
  /** Os 3 meses usados na média (do mais antigo ao mais novo). */
  readonly averageMonths: string[];
  /** `AAAA-MM` previsto para atingir a meta; `null` = sem previsão. */
  readonly etaMonth: string | null;
  /** Premissas e passos, em português, para o Claude explicar ao Yuri. */
  readonly explanation: string[];
}

/** Máximo de meses de previsão; acima disso, sem previsão. */
export const SAVINGS_ETA_MAX_MONTHS = 600;

/** Converte o valor da linha da conta (saída < 0) para o sinal da Caixinha (guardou > 0). */
export function reserveFlowCents(accountAmountCents: number): number {
  return cents(-cents(accountAmountCents));
}

const brl = (c: number) => `${c < 0 ? '-' : ''}R$ ${formatBrlComma(cents(Math.abs(c)))}`;

/** round(n / d), meio para longe do zero, d > 0. */
function roundDiv(n: number, d: number): number {
  const q = Math.floor((2 * Math.abs(n) + d) / (2 * d));
  return n < 0 ? -q : q;
}

/**
 * Meses até cobrir `missing` com `average` por mês, contados a partir do mês corrente
 * (⌈falta ÷ média⌉). `null` com média ≤ 0 ou acima de `SAVINGS_ETA_MAX_MONTHS`. Pede falta > 0.
 */
function etaMonths(missing: number, average: number): number | null {
  if (average <= 0) return null;
  const months = Math.floor((missing + average - 1) / average);
  return months <= SAVINGS_ETA_MAX_MONTHS ? months : null;
}

function checkCents(n: number, label: string): void {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${label}: centavos inválidos (${String(n)})`);
}

export function savingsProgress(input: SavingsProgressInput): SavingsProgress {
  const today = parseCivilDate(input.today);
  checkCents(input.targetCents, 'meta');
  if (input.targetCents < 0) throw new RangeError('meta negativa');
  const snap = input.snapshot;
  if (snap) {
    parseCivilDate(snap.date);
    checkCents(snap.cents, 'snapshot');
  }
  for (const f of input.flows) {
    parseCivilDate(f.date);
    checkCents(f.cents, `fluxo ${f.date}`);
  }
  for (const m of input.milestones) {
    checkCents(m.cents, `marco ${m.label}`);
    if (m.cents < 0) throw new RangeError(`marco ${m.label} negativo`);
  }

  const explanation: string[] = [];

  // saldo
  const counted = input.flows.filter((f) => f.date <= today && (!snap || f.date > snap.date));
  const flowSum = counted.reduce((a, f) => a + f.cents, 0);
  const balanceCents = cents((snap?.cents ?? 0) + flowSum);
  explanation.push(
    snap
      ? `Saldo = saldo informado em ${snap.date} (${brl(snap.cents)}) + ${counted.length} movimentação(ões) depois dessa data (${brl(flowSum)}) = ${brl(balanceCents)}.`
      : `Sem saldo informado: saldo = soma de ${counted.length} movimentação(ões) da Caixinha = ${brl(balanceCents)}.`,
  );

  const target = input.targetCents;
  const ratio = target === 0 ? 1 : Math.max(0, balanceCents) / target;
  const missingCents = Math.max(0, target - balanceCents);

  // marcos
  const sorted = [...input.milestones].sort((a, b) => a.cents - b.cents);
  const reached = sorted
    .filter((m) => m.cents <= balanceCents)
    .map((m) => ({ cents: m.cents, label: m.label }));
  const n = sorted.find((m) => m.cents > balanceCents);
  const nextMissing = n ? n.cents - balanceCents : 0;
  if (n) {
    explanation.push(`Próximo marco: ${brl(n.cents)} (${n.label}); faltam ${brl(nextMissing)}.`);
  }

  // média dos últimos 3 meses fechados
  const current = monthOf(today);
  const averageMonths = lastMonths(shiftMonth(current, -1), 3);
  const window = new Set(averageMonths);
  const windowSum = input.flows
    .filter((f) => window.has(monthOf(f.date)))
    .reduce((a, f) => a + f.cents, 0);
  const monthlyAverageCents = cents(roundDiv(windowSum, 3));
  explanation.push(
    `Média guardada nos meses fechados ${averageMonths.join(', ')}: ${brl(windowSum)} ÷ 3 = ${brl(monthlyAverageCents)} por mês.`,
  );

  // previsão
  let etaMonth: string | null = null;
  if (missingCents === 0) {
    etaMonth = current;
    explanation.push(`Meta de ${brl(target)} já atingida.`);
  } else if (monthlyAverageCents <= 0) {
    explanation.push('Sem previsão: a média dos últimos 3 meses não é positiva.');
  } else {
    const months = etaMonths(missingCents, monthlyAverageCents);
    if (months !== null) {
      etaMonth = shiftMonth(current, months);
      explanation.push(
        `Faltam ${brl(missingCents)}; nesse ritmo são ${months} mês(es) a partir de ${current}: previsão ${etaMonth}.`,
      );
    } else {
      explanation.push(
        `Sem previsão: nesse ritmo levaria mais de ${SAVINGS_ETA_MAX_MONTHS} meses.`,
      );
    }
  }

  // previsão do próximo marco (mesma regra; next sempre tem falta > 0)
  let next: SavingsProgress['next'] = null;
  if (n) {
    const months = etaMonths(nextMissing, monthlyAverageCents);
    const nextEta = months === null ? null : shiftMonth(current, months);
    next = { cents: n.cents, label: n.label, missingCents: nextMissing, etaMonth: nextEta };
    if (nextEta) {
      explanation.push(
        `Próximo marco (${n.label}): ${months} mês(es) a partir de ${current}, previsão ${nextEta}.`,
      );
    }
  }

  return {
    balanceCents,
    ratio,
    missingCents,
    reached,
    next,
    monthlyAverageCents,
    averageMonths,
    etaMonth,
    explanation,
  };
}
