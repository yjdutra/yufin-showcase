import { diffDays, parseCivilDate } from '../civil-date.ts';
import { classifyNubankLine, type LineClass } from '../import/classify.ts';
import type { Installment } from '../import/types.ts';
import { PIX_MERCHANT_PREFIX } from '../merchants/merchant.ts';
import { type Cents, cents } from '../money.ts';
import { monthOf } from './monthly-summary.ts';

/**
 * Custo do Pix no crédito (e do limite convertido em saldo).
 *
 * O Yuri faz quase todo Pix pelo cartão. Cada operação deixa três rastros:
 * - conta: "Valor adicionado na conta por cartão de crédito" (+P) e "Transferência enviada pelo
 *   Pix - <nome>" (−P), no mesmo dia, mesmo valor (e mesmo `Identificador`). P = **principal**;
 * - cartão: "Pix no Crédito - <nome>" à vista, ou em parcelas "k/N" (uma por fatura), com valor
 *   **maior** que o principal (juros + IOF embutidos), datado de 0 a ~25 dias depois do Pix.
 *
 * Custo = (Σ parcelas no cartão, incluindo as futuras) − principal. O limite convertido é igual,
 * sem nome: "Crédito em conta" (+P) na conta × "Limite convertido em saldo[ - k/N]" no cartão.
 *
 * Algoritmo (determinístico; devolve premissas e contagens para o Claude explicar):
 * 1. Conta: casa cada "Valor adicionado…" com um Pix enviado do mesmo dia e mesmo valor
 *    (prefere o mesmo `externalId`). Pix enviado sem essa perna saiu do saldo: não é Pix no
 *    crédito.
 * 2. Cartão: junta as parcelas em séries (mesma chave, mesmo N, k consecutivos, valor ±1 centavo;
 *    a 1ª pode ter 1 centavo a mais). Parcela que falta (fatura ainda não importada) é estimada
 *    com o valor das outras e a série fica `estimated`.
 * 3. Candidatos: série do cartão com data da 1ª parcela entre 0 e `maxDays` dias **depois** do
 *    Pix (mais 31 por parcela anterior faltante), total ≥ principal e acréscimo ≤
 *    `baseMarkupBps + perInstallmentMarkupBps × (N − 1)`; no Pix, o favorecido tem de casar
 *    (igual, ou um é prefixo do outro com ≥ `minPayeePrefix` letras: o Nubank trunca nomes).
 * 4. Escolha gulosa global: menor distância em dias, depois menor total (com a mesma data no
 *    cartão, o Pix mais próximo leva o menor custo: juro cresce com o prazo), depois data e id.
 *    Cada lado casa uma vez só. O que sobra vai para `unmatched`.
 */

export interface PixCostLine {
  readonly id: string;
  /** Data civil `AAAA-MM-DD`. */
  readonly date: string;
  /** Sinal do domínio (no cartão, o Pix no crédito é < 0). */
  readonly amountCents: number;
  /** Descrição bruta (com sufixo de parcela). */
  readonly description: string;
  readonly externalId?: string | null;
  /** Se ausente, vem do sufixo da descrição. */
  readonly installment?: Installment | null;
}

export interface PixCreditCostOptions {
  /** Dias entre o Pix e a 1ª parcela no cartão (padrão 31). */
  readonly maxDaysPix?: number;
  /** Idem para o limite convertido (padrão 35). */
  readonly maxDaysLimit?: number;
  /** Acréscimo máximo à vista, em pontos-base (padrão 2 500 = 25%). */
  readonly baseMarkupBps?: number;
  /** Acréscimo máximo extra por parcela além da 1ª (padrão 1 000 = 10%). */
  readonly perInstallmentMarkupBps?: number;
  /** Menor prefixo aceito ao comparar favorecido truncado (padrão 10 letras). */
  readonly minPayeePrefix?: number;
}

export type PixCostSource = 'pix_credit' | 'limit_conversion';

export interface PixCreditCostItem {
  readonly source: PixCostSource;
  /** Data do Pix (ou do crédito em conta). */
  readonly date: string;
  readonly month: string;
  /** `PIX:<NOME>` (mesma chave de `merchantKey`) ou `LIMITE CONVERTIDO EM SALDO`. */
  readonly payeeKey: string;
  readonly payee: string;
  readonly principalCents: Cents;
  readonly cardTotalCents: Cents;
  readonly costCents: Cents;
  /** Custo ÷ principal em pontos-base (1% = 100), meio arredondado para longe do zero. */
  readonly costBps: number;
  readonly installments: number;
  readonly observedInstallments: number;
  /** Alguma parcela foi estimada (fatura ainda não importada). */
  readonly estimated: boolean;
  readonly firstCardDate: string;
  readonly daysToCard: number;
  readonly accountLineIds: readonly string[];
  readonly cardLineIds: readonly string[];
}

export interface PixCostAggregate {
  readonly count: number;
  readonly principalCents: Cents;
  readonly cardTotalCents: Cents;
  readonly costCents: Cents;
  readonly costBps: number;
}

export interface UnmatchedAccountPix {
  readonly reason: 'deposit_without_pix' | 'no_card_match';
  readonly date: string;
  readonly principalCents: Cents;
  readonly payee: string | null;
  readonly accountLineIds: readonly string[];
}

export interface UnmatchedCardSeries {
  readonly source: PixCostSource;
  readonly firstCardDate: string;
  readonly payee: string | null;
  readonly cardTotalCents: Cents;
  readonly installments: number;
  readonly observedInstallments: number;
  readonly cardLineIds: readonly string[];
}

export interface PixCreditCostReport {
  readonly items: readonly PixCreditCostItem[];
  readonly totals: PixCostAggregate;
  readonly byMonth: readonly (PixCostAggregate & { readonly month: string })[];
  readonly byPayee: readonly (PixCostAggregate & {
    readonly source: PixCostSource;
    readonly payeeKey: string;
    readonly payee: string;
  })[];
  readonly unmatched: {
    readonly account: readonly UnmatchedAccountPix[];
    readonly card: readonly UnmatchedCardSeries[];
  };
  readonly stats: {
    readonly accountPixPairs: number;
    readonly matchedPix: number;
    readonly cardPixSeries: number;
    readonly accountCredits: number;
    readonly cardLimitSeries: number;
    readonly matchedLimit: number;
  };
  readonly assumptions: readonly string[];
  readonly warnings: readonly string[];
}

export interface PixCreditCostInput {
  /** Lançamentos da conta (os irrelevantes são ignorados). */
  readonly account: readonly PixCostLine[];
  /** Lançamentos do cartão (os irrelevantes são ignorados). */
  readonly card: readonly PixCostLine[];
  readonly options?: PixCreditCostOptions;
}

export const LIMIT_CONVERSION_PAYEE = 'LIMITE CONVERTIDO EM SALDO';

/** Custo em pontos-base (1% = 100), exato (BigInt); meio arredondado para longe do zero. Principal ≤ 0 → 0. */
export function costBasisPoints(costCents: number, principalCents: number): number {
  if (principalCents <= 0) return 0;
  const c = BigInt(costCents);
  const p = BigInt(principalCents);
  const num = c * 20000n + (c >= 0n ? p : -p);
  const q = num / (2n * p);
  return Number(q);
}

/** Favorecido igual, ou um prefixo do outro com pelo menos `minPrefix` letras (nome truncado). */
export function payeeMatches(a: string, b: string, minPrefix = 10): boolean {
  if (a === '' || b === '') return false;
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  return s.length >= minPrefix && l.startsWith(s);
}

// --- conta ------------------------------------------------------------------------------

interface AccountOp {
  readonly source: PixCostSource;
  readonly date: string;
  readonly principal: number;
  readonly payee: string | null;
  readonly ids: readonly string[];
}

const cmp = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);

function accountOps(lines: readonly PixCostLine[]): {
  pix: AccountOp[];
  credits: AccountOp[];
  orphanDeposits: AccountOp[];
} {
  const deposits: PixCostLine[] = [];
  const sent: { line: PixCostLine; payee: string }[] = [];
  const credits: AccountOp[] = [];
  for (const l of lines) {
    const c = classifyNubankLine({ entity: 'checking', description: l.description });
    if (c.lineClass === 'pix_credit_deposit' && l.amountCents > 0) deposits.push(l);
    else if (c.lineClass === 'pix_sent' && l.amountCents < 0) {
      sent.push({ line: l, payee: c.normalized.counterparty ?? '' });
    } else if (c.lineClass === 'account_credit' && l.amountCents > 0) {
      credits.push({
        source: 'limit_conversion',
        date: parseCivilDate(l.date),
        principal: l.amountCents,
        payee: null,
        ids: [l.id],
      });
    }
  }
  deposits.sort((a, b) => cmp(a.date, b.date) || cmp(a.id, b.id));
  sent.sort((a, b) => cmp(a.line.date, b.line.date) || cmp(a.line.id, b.line.id));
  const used = new Set<string>();
  const pix: AccountOp[] = [];
  const orphanDeposits: AccountOp[] = [];
  for (const d of deposits) {
    const same = sent.filter(
      (s) =>
        !used.has(s.line.id) && s.line.date === d.date && s.line.amountCents === -d.amountCents,
    );
    const pick =
      same.find((s) => d.externalId && s.line.externalId === d.externalId) ?? same[0] ?? null;
    if (!pick) {
      orphanDeposits.push({
        source: 'pix_credit',
        date: parseCivilDate(d.date),
        principal: d.amountCents,
        payee: null,
        ids: [d.id],
      });
      continue;
    }
    used.add(pick.line.id);
    pix.push({
      source: 'pix_credit',
      date: parseCivilDate(d.date),
      principal: d.amountCents,
      payee: pick.payee,
      ids: [d.id, pick.line.id],
    });
  }
  return { pix, credits, orphanDeposits };
}

// --- cartão -----------------------------------------------------------------------------

interface CardSeries {
  readonly source: PixCostSource;
  readonly key: string;
  readonly payee: string | null;
  readonly count: number;
  readonly parts: { k: number; date: string; amount: number; id: string }[];
}

function seriesFacts(s: CardSeries) {
  const ks = s.parts.map((p) => p.k);
  const first = s.parts.find((p) => p.k === 1);
  const regular = s.parts.find((p) => p.k !== 1) ?? s.parts[0];
  const observed = s.parts.reduce((acc, p) => acc + p.amount, 0);
  const missing = s.count - s.parts.length;
  const total = observed + missing * (regular?.amount ?? 0);
  const kMin = Math.min(...ks);
  const anchor = first ?? s.parts.reduce((a, b) => (a.date <= b.date ? a : b));
  return {
    total,
    estimated: missing > 0,
    anchorDate: anchor.date,
    missingBefore: kMin - 1,
    ids: s.parts.map((p) => p.id),
  };
}

function cardSeries(lines: readonly PixCostLine[], warnings: string[]): CardSeries[] {
  const rows: {
    source: PixCostSource;
    key: string;
    payee: string | null;
    k: number;
    n: number;
    line: PixCostLine;
  }[] = [];
  for (const l of lines) {
    const c = classifyNubankLine({ entity: 'credit_card', description: l.description });
    const cls: LineClass = c.lineClass;
    if (cls !== 'pix_credit' && cls !== 'credit_limit_conversion') continue;
    if (!(l.amountCents < 0)) {
      warnings.push(`linha ${l.id} de Pix no crédito/limite com valor ≥ 0 ignorada`);
      continue;
    }
    const inst = l.installment ?? c.normalized.installment ?? null;
    rows.push({
      source: cls === 'pix_credit' ? 'pix_credit' : 'limit_conversion',
      key: c.normalized.key,
      payee: cls === 'pix_credit' ? (c.normalized.counterparty ?? null) : null,
      k: inst?.number ?? 1,
      n: inst?.count ?? 1,
      line: { ...l, date: parseCivilDate(l.date) },
    });
  }
  rows.sort((a, b) => cmp(a.line.date, b.line.date) || a.k - b.k || cmp(a.line.id, b.line.id));
  const series: CardSeries[] = [];
  for (const r of rows) {
    const amount = -r.line.amountCents;
    const part = { k: r.k, date: r.line.date, amount, id: r.line.id };
    if (r.n > 1 && r.k > 1) {
      const open = series.find((s) => {
        if (s.source !== r.source || s.key !== r.key || s.count !== r.n) return false;
        const last = s.parts[s.parts.length - 1];
        if (!last || last.k !== r.k - 1) return false;
        const ref = s.parts.find((p) => p.k !== 1) ?? last;
        return Math.abs(ref.amount - amount) <= 1 && last.date <= r.line.date;
      });
      if (open) {
        open.parts.push(part);
        continue;
      }
    }
    series.push({ source: r.source, key: r.key, payee: r.payee, count: r.n, parts: [part] });
  }
  return series;
}

// --- casamento --------------------------------------------------------------------------

interface Candidate {
  readonly op: number;
  readonly s: number;
  readonly days: number;
  readonly total: number;
  readonly date: string;
}

function match(
  ops: readonly AccountOp[],
  series: readonly CardSeries[],
  maxDays: number,
  o: Required<PixCreditCostOptions>,
): Map<number, number> {
  const facts = series.map(seriesFacts);
  const cands: Candidate[] = [];
  ops.forEach((op, i) => {
    series.forEach((s, j) => {
      if (s.source !== op.source) return;
      const f = facts[j] as ReturnType<typeof seriesFacts>;
      const days = diffDays(parseCivilDate(f.anchorDate), parseCivilDate(op.date));
      if (days < 0 || days > maxDays + 31 * f.missingBefore) return;
      if (f.total < op.principal) return;
      const maxBps = o.baseMarkupBps + o.perInstallmentMarkupBps * (s.count - 1);
      if (costBasisPoints(f.total - op.principal, op.principal) > maxBps) return;
      if (op.source === 'pix_credit') {
        if (!payeeMatches(op.payee ?? '', s.payee ?? '', o.minPayeePrefix)) return;
      }
      cands.push({ op: i, s: j, days, total: f.total, date: op.date });
    });
  });
  cands.sort(
    (a, b) =>
      a.days - b.days ||
      a.total - b.total ||
      cmp(a.date, b.date) ||
      cmp(ops[a.op]?.ids[0] ?? '', ops[b.op]?.ids[0] ?? '') ||
      cmp(series[a.s]?.parts[0]?.id ?? '', series[b.s]?.parts[0]?.id ?? ''),
  );
  const pairs = new Map<number, number>();
  const usedS = new Set<number>();
  for (const c of cands) {
    if (pairs.has(c.op) || usedS.has(c.s)) continue;
    pairs.set(c.op, c.s);
    usedS.add(c.s);
  }
  return pairs;
}

function aggregate(items: readonly PixCreditCostItem[]): PixCostAggregate {
  let principal = 0;
  let total = 0;
  for (const it of items) {
    principal += it.principalCents;
    total += it.cardTotalCents;
  }
  return {
    count: items.length,
    principalCents: cents(principal),
    cardTotalCents: cents(total),
    costCents: cents(total - principal),
    costBps: costBasisPoints(total - principal, principal),
  };
}

const DEFAULTS: Required<PixCreditCostOptions> = {
  maxDaysPix: 31,
  maxDaysLimit: 35,
  baseMarkupBps: 2500,
  perInstallmentMarkupBps: 1000,
  minPayeePrefix: 10,
};

export function pixCreditCost(input: PixCreditCostInput): PixCreditCostReport {
  const o: Required<PixCreditCostOptions> = { ...DEFAULTS, ...input.options };
  const warnings: string[] = [];
  const { pix, credits, orphanDeposits } = accountOps(input.account);
  const series = cardSeries(input.card, warnings);
  const pixSeries = series.filter((s) => s.source === 'pix_credit');
  const limitSeries = series.filter((s) => s.source === 'limit_conversion');

  const items: PixCreditCostItem[] = [];
  const unmatchedAccount: UnmatchedAccountPix[] = orphanDeposits.map((d) => ({
    reason: 'deposit_without_pix',
    date: d.date,
    principalCents: cents(d.principal),
    payee: null,
    accountLineIds: d.ids,
  }));
  const usedSeries = new Set<CardSeries>();

  const run = (ops: AccountOp[], pool: CardSeries[], maxDays: number, listUnmatched: boolean) => {
    const pairs = match(ops, pool, maxDays, o);
    ops.forEach((op, i) => {
      const j = pairs.get(i);
      if (j === undefined) {
        if (listUnmatched) {
          unmatchedAccount.push({
            reason: 'no_card_match',
            date: op.date,
            principalCents: cents(op.principal),
            payee: op.payee,
            accountLineIds: op.ids,
          });
        }
        return;
      }
      const s = pool[j] as CardSeries;
      usedSeries.add(s);
      const f = seriesFacts(s);
      const cost = f.total - op.principal;
      const payee = op.source === 'pix_credit' ? (op.payee ?? '') : LIMIT_CONVERSION_PAYEE;
      items.push({
        source: op.source,
        date: op.date,
        month: monthOf(op.date),
        payeeKey: op.source === 'pix_credit' ? `${PIX_MERCHANT_PREFIX}${payee}` : payee,
        payee,
        principalCents: cents(op.principal),
        cardTotalCents: cents(f.total),
        costCents: cents(cost),
        costBps: costBasisPoints(cost, op.principal),
        installments: s.count,
        observedInstallments: s.parts.length,
        estimated: f.estimated,
        firstCardDate: f.anchorDate,
        daysToCard: diffDays(parseCivilDate(f.anchorDate), parseCivilDate(op.date)),
        accountLineIds: op.ids,
        cardLineIds: f.ids,
      });
    });
  };
  run(pix, pixSeries, o.maxDaysPix, true);
  // "Crédito em conta" sem par não é erro: pode ser cashback, devolução etc.
  run(credits, limitSeries, o.maxDaysLimit, false);

  items.sort(
    (a, b) => cmp(a.date, b.date) || cmp(a.accountLineIds[0] ?? '', b.accountLineIds[0] ?? ''),
  );
  unmatchedAccount.sort(
    (a, b) => cmp(a.date, b.date) || cmp(a.accountLineIds[0] ?? '', b.accountLineIds[0] ?? ''),
  );

  const unmatchedCard: UnmatchedCardSeries[] = series
    .filter((s) => !usedSeries.has(s))
    .map((s) => {
      const f = seriesFacts(s);
      return {
        source: s.source,
        firstCardDate: f.anchorDate,
        payee: s.payee,
        cardTotalCents: cents(f.total),
        installments: s.count,
        observedInstallments: s.parts.length,
        cardLineIds: f.ids,
      };
    })
    .sort(
      (a, b) =>
        cmp(a.firstCardDate, b.firstCardDate) ||
        cmp(a.cardLineIds[0] ?? '', b.cardLineIds[0] ?? ''),
    );

  const months = [...new Set(items.map((i) => i.month))].sort();
  const byMonth = months.map((m) => ({
    month: m,
    ...aggregate(items.filter((i) => i.month === m)),
  }));
  const payeeKeys = [...new Set(items.map((i) => `${i.source}|${i.payeeKey}`))];
  const byPayee = payeeKeys
    .map((pk) => {
      const group = items.filter((i) => `${i.source}|${i.payeeKey}` === pk);
      const first = group[0] as PixCreditCostItem;
      return {
        source: first.source,
        payeeKey: first.payeeKey,
        payee: first.payee,
        ...aggregate(group),
      };
    })
    .sort((a, b) => b.costCents - a.costCents || cmp(a.payeeKey, b.payeeKey));

  const matchedPix = items.filter((i) => i.source === 'pix_credit').length;
  const matchedLimit = items.length - matchedPix;
  if (items.some((i) => i.estimated)) {
    warnings.push('há parcelas futuras estimadas pelo valor das parcelas conhecidas');
  }

  return {
    items,
    totals: aggregate(items),
    byMonth,
    byPayee,
    unmatched: { account: unmatchedAccount, card: unmatchedCard },
    stats: {
      accountPixPairs: pix.length,
      matchedPix,
      cardPixSeries: pixSeries.length,
      accountCredits: credits.length,
      cardLimitSeries: limitSeries.length,
      matchedLimit,
    },
    assumptions: [
      'Principal = valor do Pix enviado na conta (a perna "Valor adicionado na conta por cartão de crédito" do mesmo dia).',
      'Total no cartão = soma das parcelas do "Pix no Crédito", incluindo as futuras; parcela não importada é estimada pelo valor das outras.',
      'Custo = total no cartão − principal (juros + IOF embutidos pelo Nubank). Percentual sobre o principal, sem anualizar.',
      `Casamento: mesmo favorecido (nome igual ou truncado), 1ª parcela de 0 a ${o.maxDaysPix} dias depois do Pix, acréscimo até ${o.baseMarkupBps / 100}% à vista + ${o.perInstallmentMarkupBps / 100}% por parcela extra.`,
      `Limite convertido: "Crédito em conta" × "Limite convertido em saldo" de 0 a ${o.maxDaysLimit} dias depois, mesmo teto de acréscimo; sem nome, é o casamento menos seguro.`,
      'Mês = data do Pix na conta.',
    ],
    warnings: [...new Set(warnings)],
  };
}
