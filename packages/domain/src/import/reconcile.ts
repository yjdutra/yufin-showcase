import { type CivilDate, diffDays } from '../civil-date.ts';
import type { Cents } from '../money.ts';
import type { SystemHint } from './classify.ts';
import { foldText, normalizeDescription, splitInstallmentSuffix } from './normalize.ts';
import type { StatementEntity } from './types.ts';

/**
 * Reconciliação pura (o serviço grava o resultado).
 *
 * 1. `reconcileTransfers`: pareia "Pagamento de fatura" (conta, valor < 0) com "Pagamento
 *    recebido" (cartão, valor > 0) de **mesmo valor absoluto** e datas a até ±`windowDays` (3).
 *    Vence o par mais próximo; se no menor nível de distância um lado tem dois candidatos, nenhum
 *    dos envolvidos pareia e sai um aviso `AMBIGUOUS_TRANSFER`. A perna sem par continua
 *    `transfer` (nunca vira despesa), só sem `transfer_id`.
 *    Pernas de Pix no crédito (`pix_credito`/`limite_convertido`) não são pareadas aqui: valores e
 *    datas divergem (juros embutidos) e o `kind = transfer` já evita a dupla contagem.
 * 2. `linkRelatedLines`: liga `IOF de "X"` e `Estorno de "X"` à compra X, quando dá para saber
 *    qual é. Ambíguo → sem vínculo e aviso.
 */

export interface TransferLeg {
  readonly id: string;
  readonly entity: StatementEntity;
  readonly date: CivilDate;
  readonly amountCents: Cents;
  readonly systemHint?: SystemHint;
  /** Alternativa a `systemHint`: `line_class` gravado (`invoice_payment` = pagamento de fatura). */
  readonly lineClass?: string | null;
}

export interface TransferPair {
  /** Perna da conta corrente (sai dinheiro). */
  readonly checkingLegId: string;
  /** Perna do cartão (entra pagamento). */
  readonly cardLegId: string;
  /** |data da conta − data do cartão| em dias. */
  readonly daysApart: number;
  /** Valor absoluto pago. */
  readonly amountCents: Cents;
}

export interface ReconcileWarning {
  readonly code: 'AMBIGUOUS_TRANSFER' | 'AMBIGUOUS_RELATED' | 'RELATED_NOT_FOUND';
  readonly message: string;
  readonly lineIds: readonly string[];
}

export interface ReconcileTransfersResult {
  readonly pairs: readonly TransferPair[];
  /** Pernas de pagamento de fatura que ficaram sem par (aguardando contraparte ou ambíguas). */
  readonly unmatched: readonly string[];
  readonly warnings: readonly ReconcileWarning[];
}

export const DEFAULT_TRANSFER_WINDOW_DAYS = 3;

export function reconcileTransfers(
  legs: readonly TransferLeg[],
  options: { windowDays?: number } = {},
): ReconcileTransfersResult {
  const windowDays = options.windowDays ?? DEFAULT_TRANSFER_WINDOW_DAYS;
  const payments = legs.filter(
    (l) => l.systemHint === 'pagamento_fatura' || l.lineClass === 'invoice_payment',
  );
  const checking = payments.filter((l) => l.entity === 'checking' && l.amountCents < 0);
  const card = payments.filter((l) => l.entity === 'credit_card' && l.amountCents > 0);

  type Edge = { a: TransferLeg; c: TransferLeg; d: number };
  const edges: Edge[] = [];
  for (const a of checking) {
    for (const c of card) {
      if (a.amountCents !== -c.amountCents) continue;
      const d = Math.abs(diffDays(a.date, c.date));
      if (d <= windowDays) edges.push({ a, c, d });
    }
  }

  const done = new Set<string>(); // pareadas ou ambíguas
  const pairs: TransferPair[] = [];
  const warnings: ReconcileWarning[] = [];
  for (let level = 0; level <= windowDays; level++) {
    const live = edges.filter((e) => e.d === level && !done.has(e.a.id) && !done.has(e.c.id));
    const degree = new Map<string, number>();
    for (const e of live) {
      degree.set(e.a.id, (degree.get(e.a.id) ?? 0) + 1);
      degree.set(e.c.id, (degree.get(e.c.id) ?? 0) + 1);
    }
    const ambiguousIds = new Set<string>();
    for (const e of live) {
      if ((degree.get(e.a.id) ?? 0) === 1 && (degree.get(e.c.id) ?? 0) === 1) {
        pairs.push({
          checkingLegId: e.a.id,
          cardLegId: e.c.id,
          daysApart: e.d,
          amountCents: e.c.amountCents,
        });
        done.add(e.a.id);
        done.add(e.c.id);
      } else {
        ambiguousIds.add(e.a.id);
        ambiguousIds.add(e.c.id);
      }
    }
    if (ambiguousIds.size > 0) {
      const ids = [...ambiguousIds].sort();
      for (const id of ids) done.add(id);
      warnings.push({
        code: 'AMBIGUOUS_TRANSFER',
        message: `pagamentos de fatura com mais de um par possível a ${level} dia(s); nada foi pareado, pareie à mão`,
        lineIds: ids,
      });
    }
  }
  const paired = new Set(pairs.flatMap((p) => [p.checkingLegId, p.cardLegId]));
  const unmatched = [...checking, ...card].filter((l) => !paired.has(l.id)).map((l) => l.id);
  return { pairs, unmatched, warnings };
}

// --- IOF e estorno → compra original ---

export interface LinkableLine {
  readonly id: string;
  readonly date: CivilDate;
  /** Sinal do domínio (no cartão: compra < 0, estorno > 0). */
  readonly amountCents: Cents;
  readonly description: string;
}

export interface RelatedLink {
  readonly lineId: string;
  readonly relatedId: string;
  readonly relation: 'iof' | 'refund';
}

/** Janela máxima entre a compra e o IOF / o estorno. */
export const IOF_WINDOW_DAYS = 31;
export const REFUND_WINDOW_DAYS = 365;

/**
 * Liga cada IOF e estorno à compra de mesmo título (o texto entre aspas), entre as linhas do
 * cartão passadas (pode incluir faturas anteriores):
 * - IOF: compra com data ≤ IOF (até 31 dias), a mais próxima; cada compra recebe no máximo 1 IOF.
 * - Estorno: compra com data ≤ estorno (até 365 dias) e |valor| ≥ estorno; prefere valor igual,
 *   depois a mais próxima.
 * Título: igualdade do texto sem acento/caixa (sem sufixo de parcela); se nada casar, igualdade da
 * chave normalizada. Empate entre compras diferentes (valores distintos) → sem vínculo e aviso;
 * empate entre compras idênticas → a primeira na ordem recebida.
 */
export function linkRelatedLines(lines: readonly LinkableLine[]): {
  links: RelatedLink[];
  warnings: ReconcileWarning[];
} {
  const parsed = lines.map((l) => ({ line: l, n: normalizeDescription(l.description) }));
  const purchases = parsed
    .filter((p) => p.n.kind === 'generic' && p.line.amountCents < 0)
    .map((p) => ({
      ...p,
      folded: foldText(splitInstallmentSuffix(p.line.description).base),
      key: p.n.key,
    }));
  const links: RelatedLink[] = [];
  const warnings: ReconcileWarning[] = [];
  const iofTaken = new Set<string>();

  const targets = parsed
    .filter((p) => (p.n.kind === 'iof' || p.n.kind === 'refund') && p.n.ref !== undefined)
    .sort((x, y) => (x.line.date < y.line.date ? -1 : x.line.date > y.line.date ? 1 : 0));

  for (const t of targets) {
    const relation = t.n.kind === 'iof' ? 'iof' : 'refund';
    const ref = t.n.ref ?? '';
    const refFolded = foldText(ref);
    const refKey = normalizeDescription(ref).key;
    const window = relation === 'iof' ? IOF_WINDOW_DAYS : REFUND_WINDOW_DAYS;
    const eligible = purchases.filter((p) => {
      const d = diffDays(t.line.date, p.line.date);
      if (d < 0 || d > window) return false;
      if (relation === 'iof') return !iofTaken.has(p.line.id);
      return -p.line.amountCents >= Math.abs(t.line.amountCents);
    });
    let pool = eligible.filter((p) => p.folded === refFolded);
    if (pool.length === 0) pool = eligible.filter((p) => p.key === refKey);
    if (pool.length === 0) {
      warnings.push({
        code: 'RELATED_NOT_FOUND',
        message: `${relation === 'iof' ? 'IOF' : 'estorno'} sem compra original identificável nas linhas disponíveis`,
        lineIds: [t.line.id],
      });
      continue;
    }
    if (relation === 'refund') {
      const exact = pool.filter((p) => -p.line.amountCents === t.line.amountCents);
      if (exact.length > 0) pool = exact;
    }
    const best = Math.min(...pool.map((p) => diffDays(t.line.date, p.line.date)));
    const closest = pool.filter((p) => diffDays(t.line.date, p.line.date) === best);
    const first = closest[0];
    if (!first) continue;
    const identical = closest.every((p) => p.line.amountCents === first.line.amountCents);
    if (!identical) {
      warnings.push({
        code: 'AMBIGUOUS_RELATED',
        message: `${relation === 'iof' ? 'IOF' : 'estorno'} com mais de uma compra possível; vincule à mão`,
        lineIds: [t.line.id, ...closest.map((p) => p.line.id)],
      });
      continue;
    }
    if (relation === 'iof') iofTaken.add(first.line.id);
    links.push({ lineId: t.line.id, relatedId: first.line.id, relation });
  }
  return { links, warnings };
}
