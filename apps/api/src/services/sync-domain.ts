import type { ImportWarning, StatementAccountKind, TransactionKind } from '@yufin/contracts';
import {
  type CivilDate,
  caixinhaBalance,
  cents,
  classifyNubankLine,
  DEFAULT_CARD_CYCLE,
  type InvoiceCycleConfig,
  invoiceForPluggyLine,
  linkRelatedLines,
  mapPluggyTransactions,
  pluggyAmountToCents,
} from '@yufin/domain';
import type {
  PluggyBill,
  PluggyInvestment,
  PluggyTransaction,
} from '../integrations/pluggy/client.ts';
import type { CardCycleConfig } from './import-domain.ts';

/**
 * Porta da sincronização com o Pluggy (ADR 0017): o serviço `sync.ts` só fala com esta interface;
 * as regras ficam em `@yufin/domain` (`packages/domain/src/sync`). O adaptador abaixo só converte
 * formas.
 */

/** Lançamento do Pluggy pronto para gravar (padrão Nubank, sinal do domínio). */
export interface SyncLine {
  externalId: string;
  date: string;
  amountCents: number;
  /** Descrição reescrita no padrão do Nubank (dado não confiável). */
  descriptionRaw: string;
  descriptionNorm: string;
  kind: TransactionKind;
  lineClass: string | null;
  installment: { index: number; count: number } | null;
  /** Cartão: fatura fechada do Pluggy (`null` = aberta). */
  billId: string | null;
  /** `PENDING` no Pluggy (pode mudar de valor ou sumir). */
  pending: boolean;
  /** Índice (no mesmo lote) da compra a que IOF/estorno se refere. */
  relatedIndex: number | null;
}

export interface SyncDomain {
  /** Corte do histórico (ADR 0017): linhas anteriores são ignoradas; janela da 1ª execução. */
  readonly cutoffDate: string;
  /** Sobreposição (dias) da janela com a última sincronização bem-sucedida. */
  readonly overlapDays: number;
  mapTransactions(
    txs: readonly PluggyTransaction[],
    accountKind: StatementAccountKind,
  ): { lines: SyncLine[]; warnings: ImportWarning[] };
  /** Vencimento (nominal) da fatura de uma linha do cartão. */
  invoiceDueDate(
    line: { billId: string | null; date: string },
    bills: readonly PluggyBill[],
    card: CardCycleConfig,
  ): { dueDate: string; warnings: ImportWarning[] };
  /** Saldo da Caixinha (investimentos da Nu Financeira não resgatados; `isCaixinhaInvestment`). */
  caixinhaBalanceCents(investments: readonly PluggyInvestment[]): number;
  /** Valor decimal do Pluggy (reais) → centavos inteiros, sem aritmética de float. */
  amountToCents(value: number): number;
}

/** Corte do histórico por arquivo (ADR 0017). */
export const SYNC_CUTOFF_DATE = '2026-06-01';
/** Sobreposição da janela (ADR 0017). */
export const SYNC_OVERLAP_DAYS = 10;

function toCycleConfig(card: CardCycleConfig): InvoiceCycleConfig {
  const dueDay = card.dueDay ?? DEFAULT_CARD_CYCLE.dueDay;
  if (card.cycleStrategy === 'dueMinusDays' && card.cycleDays !== null) {
    return { strategy: 'dueMinusDays', dueDay, closingOffsetDays: card.cycleDays };
  }
  return { strategy: 'calendarMonth', dueDay };
}

const toWarning = (w: { code: string; message: string }): ImportWarning => ({
  code: w.code,
  message: w.message,
});

export const pluggySyncDomain: SyncDomain = {
  cutoffDate: SYNC_CUTOFF_DATE,
  overlapDays: SYNC_OVERLAP_DAYS,

  mapTransactions(txs, accountKind) {
    const mapped = mapPluggyTransactions(txs, accountKind);
    const warnings: ImportWarning[] = [];
    const lines: SyncLine[] = mapped.map((r) => {
      warnings.push(...r.warnings.map(toWarning));
      const c = classifyNubankLine({ entity: accountKind, description: r.entry.description });
      return {
        externalId: r.entry.externalId,
        date: r.entry.date,
        amountCents: r.entry.amountCents,
        descriptionRaw: r.entry.description,
        descriptionNorm: c.normalized.key,
        kind: c.kind,
        lineClass: c.lineClass,
        installment: r.entry.installment
          ? { index: r.entry.installment.number, count: r.entry.installment.count }
          : null,
        billId: r.entry.billId,
        pending: r.entry.pending,
        relatedIndex: null,
      };
    });
    // IOF/estorno → compra, no mesmo lote (ids = índice).
    const related = linkRelatedLines(
      lines.map((l, i) => ({
        id: String(i),
        date: l.date as CivilDate,
        amountCents: cents(l.amountCents),
        description: l.descriptionRaw,
      })),
    );
    for (const link of related.links) {
      const line = lines[Number(link.lineId)];
      if (line) line.relatedIndex = Number(link.relatedId);
    }
    warnings.push(...related.warnings.map(toWarning));
    return { lines, warnings };
  },

  invoiceDueDate(line, bills, card) {
    const out = invoiceForPluggyLine(
      { billId: line.billId, date: line.date as CivilDate },
      bills,
      toCycleConfig(card),
    );
    return { dueDate: out.dueDate, warnings: out.warnings.map(toWarning) };
  },

  caixinhaBalanceCents: (investments) => caixinhaBalance(investments),

  amountToCents(value) {
    const { cents } = pluggyAmountToCents(value);
    return value < 0 ? -cents : cents;
  },
};
