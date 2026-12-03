import type { CivilDate } from '../civil-date.ts';
import type { Cents } from '../money.ts';
import type { Installment } from './types.ts';

/**
 * Diff de importação (ADR 0013): compara as linhas do arquivo (com chave v1) com as linhas já
 * importadas e decide o que fazer com cada uma. Puro: o serviço aplica o plano numa `operation`.
 *
 * Para cada linha do arquivo, pela chave:
 * - não existe → `insert`;
 * - existe viva e igual → `unchanged`; viva com campo fora da chave diferente (data da parcela
 *   redatada, texto) → `update` (a categoria fica);
 * - existe apagada por `import_replaced` ou `undo` → `restore` (com as mudanças, se houver);
 * - existe apagada pelo Yuri (`user`, ou motivo desconhecido) → `skippedUserDeleted` (não volta).
 *
 * Linha viva com chave que **não** está no arquivo → `remove` (soft delete `import_replaced`), só
 * quando `removeMissing` (fatura). Arquivo de conta é aditivo (`removeMissing: false`). Linhas sem
 * chave (manuais) nunca são removidas.
 */

export type DeletedReason = 'user' | 'import_replaced' | 'undo';

export interface ExistingImportedLine {
  readonly id: string;
  /** `null` = lançamento manual (fica fora do diff). */
  readonly idempotencyKey: string | null;
  readonly date: CivilDate;
  readonly amountCents: Cents;
  readonly description: string;
  readonly installment?: Installment | null;
  /** `true` se está em soft delete. */
  readonly deleted: boolean;
  readonly deletedReason: DeletedReason | null;
}

export interface IncomingLine {
  readonly idempotencyKey: string;
  readonly date: CivilDate;
  readonly amountCents: Cents;
  readonly description: string;
  readonly installment?: Installment;
}

export type LineChange = 'date' | 'amountCents' | 'description' | 'installment';

export interface MatchedLine<E, I> {
  readonly existing: E;
  readonly incoming: I;
  /** Campos que mudaram (vazio = igual). */
  readonly changes: readonly LineChange[];
}

export interface ImportPlan<E extends ExistingImportedLine, I extends IncomingLine> {
  readonly insert: readonly I[];
  readonly restore: readonly MatchedLine<E, I>[];
  readonly update: readonly MatchedLine<E, I>[];
  readonly unchanged: readonly MatchedLine<E, I>[];
  readonly remove: readonly E[];
  readonly skippedUserDeleted: readonly MatchedLine<E, I>[];
}

export interface PlanOptions {
  /** Fatura: `true` (o que sumiu vai para soft delete). Conta: `false`. */
  readonly removeMissing: boolean;
}

function diff(e: ExistingImportedLine, i: IncomingLine): LineChange[] {
  const out: LineChange[] = [];
  if (e.date !== i.date) out.push('date');
  if (e.amountCents !== i.amountCents) out.push('amountCents');
  if (e.description !== i.description) out.push('description');
  const a = e.installment ?? null;
  const b = i.installment ?? null;
  if ((a?.number ?? null) !== (b?.number ?? null) || (a?.count ?? null) !== (b?.count ?? null)) {
    out.push('installment');
  }
  return out;
}

export function planStatementImport<E extends ExistingImportedLine, I extends IncomingLine>(
  incoming: readonly I[],
  existing: readonly E[],
  options: PlanOptions,
): ImportPlan<E, I> {
  const byKey = new Map<string, E>();
  for (const e of existing) {
    if (e.idempotencyKey === null) continue;
    if (byKey.has(e.idempotencyKey)) {
      throw new RangeError(`planStatementImport: chave duplicada entre as existentes (${e.id})`);
    }
    byKey.set(e.idempotencyKey, e);
  }
  const insert: I[] = [];
  const restore: MatchedLine<E, I>[] = [];
  const update: MatchedLine<E, I>[] = [];
  const unchanged: MatchedLine<E, I>[] = [];
  const skippedUserDeleted: MatchedLine<E, I>[] = [];
  const seen = new Set<string>();

  for (const inc of incoming) {
    if (seen.has(inc.idempotencyKey)) {
      throw new RangeError(
        `planStatementImport: chave repetida no arquivo (${inc.idempotencyKey}); use idempotencyKeys`,
      );
    }
    seen.add(inc.idempotencyKey);
    const ex = byKey.get(inc.idempotencyKey);
    if (!ex) {
      insert.push(inc);
      continue;
    }
    const m: MatchedLine<E, I> = { existing: ex, incoming: inc, changes: diff(ex, inc) };
    if (!ex.deleted) {
      (m.changes.length === 0 ? unchanged : update).push(m);
    } else if (ex.deletedReason === 'import_replaced' || ex.deletedReason === 'undo') {
      restore.push(m);
    } else {
      skippedUserDeleted.push(m);
    }
  }

  const remove = options.removeMissing
    ? existing.filter((e) => !e.deleted && e.idempotencyKey !== null && !seen.has(e.idempotencyKey))
    : [];

  return { insert, restore, update, unchanged, remove, skippedUserDeleted };
}

/** Fatura: substitui por diff (o que sumiu do arquivo vai para soft delete). */
export function planInvoiceImport<E extends ExistingImportedLine, I extends IncomingLine>(
  incoming: readonly I[],
  existing: readonly E[],
): ImportPlan<E, I> {
  return planStatementImport(incoming, existing, { removeMissing: true });
}

/** Conta: aditivo (linha ausente = fora do período do arquivo). */
export function planAccountImport<E extends ExistingImportedLine, I extends IncomingLine>(
  incoming: readonly I[],
  existing: readonly E[],
): ImportPlan<E, I> {
  return planStatementImport(incoming, existing, { removeMissing: false });
}
