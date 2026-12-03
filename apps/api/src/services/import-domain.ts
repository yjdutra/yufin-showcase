import {
  IMPORT_MAX_CONTENT_CHARS,
  IMPORT_MAX_LINES,
  type ImportFileFormat,
  type ImportWarning,
  type InvoiceComposition,
  type InvoiceStatus,
  LedgerErrorCode,
  type StatementAccountKind,
  type TransactionKind,
} from '@yufin/contracts';
import {
  type Cents,
  type CivilDate,
  cents,
  DEFAULT_ADOPTION_OPTIONS,
  defaultCardCycleFor,
  type ExistingImportedLine,
  foldText,
  INVOICE_PAYMENT_TOLERANCE_CENTS,
  type IncomingLine,
  type InvoiceCycleConfig,
  invoicePeriodForDue,
  invoiceStatus,
  invoiceTotals,
  linkRelatedLines,
  merchantKey,
  type PreparedEntry,
  parseCivilDate,
  parseStatement,
  planAdoption,
  planStatementImport,
  prepareEntries,
  type ReconcileWarning,
  reconcileTransfers,
  StatementParseError,
  sumCents,
} from '@yufin/domain';

/**
 * **Ponto de integração com o domínio** (`packages/domain/src/import/` e `invoice-cycle.ts`, tarefa
 * A3 do especialista-financeiro). Os serviços da API (`import.ts`, `ledger.ts`) dependem só desta
 * porta; as regras de negócio (parsers, normalização, classificação, chave de idempotência, diff da
 * fatura, reconciliação, ciclo e status da fatura) **não** são escritas aqui.
 *
 * `nubankImportDomain` (abaixo) é o adaptador sobre `@yufin/domain` (tarefa A8): só converte formas
 * (`installment.number` ↔ `index`, `cycleDays` ↔ `closingOffsetDays`, índices ↔ ids), sem regra.
 */

/** Linha do arquivo já parseada, normalizada (sinal do ADR 0007), classificada e com chave. */
export interface ImportEntry {
  /** Linha do arquivo (1 = cabeçalho), para avisos. */
  line: number;
  date: string;
  amountCents: number;
  /** Texto bruto (dado não confiável). */
  descriptionRaw: string;
  /** `normalizeDescription(descriptionRaw)`. */
  descriptionNorm: string;
  kind: TransactionKind;
  /** Rótulo de `classifyNubankLine` (`purchase`, `refund`, `iof`, `invoice_payment`, `pix_credit`…). */
  lineClass: string;
  installment: { index: number; count: number } | null;
  /** `v1:` + JSON da tupla (ADR 0013). Única dentro do arquivo. */
  idempotencyKey: string;
  /** Índice (em `entries`) da compra a que esta linha se refere (`IOF de "X"`, `Estorno de "X"`). */
  relatedEntryIndex: number | null;
}

/** Resultado de detectar + parsear um arquivo. */
export interface PreparedImport {
  format: ImportFileFormat;
  accountKind: StatementAccountKind;
  /** Só CSV do cartão: vencimento (nome do arquivo ou `dueDate` do pedido). */
  dueDate: string | null;
  entries: ImportEntry[];
  /** Só OFX: `LEDGERBAL`. */
  balanceAnchor: { date: string; cents: number } | null;
  warnings: ImportWarning[];
}

export interface PrepareImportInput {
  fileName: string;
  content: string;
  format: 'auto' | ImportFileFormat;
  dueDate: string | undefined;
}

/** Lançamento já gravado, visto pelo planejador (inclui apagados: a chave não tem filtro). */
export interface ExistingImported {
  id: string;
  idempotencyKey: string;
  date: string;
  amountCents: number;
  descriptionRaw: string;
  installment: { index: number; count: number } | null;
  deletedReason: 'user' | 'import_replaced' | 'undo' | null;
}

/**
 * Plano de aplicação (ADR 0013). `additive` (conta): só insere/restaura. `replace` (fatura): o que
 * sumiu do arquivo vai para `remove`.
 */
export interface ImportPlan {
  insert: number[];
  /** Linha apagada por `import_replaced`/`undo` que voltou: restaura com os dados da entrada. */
  restore: Array<{ id: string; entry: number }>;
  /** Casou pela chave mas mudou o que a chave não cobre (ex.: data de parcela redatada). */
  update: Array<{ id: string; entry: number }>;
  unchanged: Array<{ id: string; entry: number }>;
  remove: string[];
  skippedUserDeleted: Array<{ id: string; entry: number }>;
}

/** Perna de transferência ainda solta (`kind = 'transfer'`, `transfer_id` nulo). */
export interface UnpairedLeg {
  id: string;
  accountId: string;
  accountKind: StatementAccountKind;
  date: string;
  amountCents: number;
  lineClass: string | null;
}

export interface ReconcileOutcome {
  pairs: Array<[string, string]>;
  warnings: ImportWarning[];
}

/** Linha vista pela adoção (ADR 0017): identidade, data civil, valor (sinal do domínio) e texto. */
export interface AdoptionLine {
  id: string;
  date: string;
  amountCents: number;
  /** Descrição (dado não confiável): dá a chave de comparação dos passes aproximados. */
  description: string;
  installment: { index: number; count: number } | null;
}

export interface CardCycleConfig {
  cycleStrategy: 'calendarMonth' | 'dueMinusDays';
  cycleDays: number | null;
  dueDay: number | null;
}

/** Linha da fatura vista pelo resumo (só não apagadas). */
export interface InvoiceLine {
  amountCents: number;
  kind: TransactionKind;
  lineClass: string | null;
  transferId: string | null;
}

export interface InvoiceSummaryInput {
  dueDate: string;
  periodStart: string;
  periodEnd: string;
  lines: InvoiceLine[];
  /**
   * Pernas do cartão pareadas como pagamento, na janela `(periodEnd, dueDate + 3 d]` (ADR 0012),
   * candidatas a quitar esta fatura.
   */
  payments: Array<{ date: string; amountCents: number; lineClass: string | null }>;
  today: string;
}

export interface InvoiceSummary {
  totalCents: number;
  paidCents: number;
  status: InvoiceStatus;
  composition: InvoiceComposition;
}

export interface ImportDomain {
  /** Detecta o formato pelo conteúdo e parseia. Rejeição → `ImportRejected`. */
  prepareImport(input: PrepareImportInput): PreparedImport;
  /** Diff entre o arquivo e o que existe (ADR 0013). */
  planImport(input: {
    mode: 'additive' | 'replace';
    existing: ExistingImported[];
    entries: ImportEntry[];
  }): ImportPlan;
  /**
   * Adoção (ADR 0017, `planAdoption` do domínio): casa linhas que chegam (Pluggy ou arquivo) com
   * linhas da mesma conta vindas do outro lado e ainda sem par: exato (data + valor, ordinal);
   * com a mesma chave de entidade, valor ±1 centavo, parcela k/N ou data ±1 dia; por fim, par
   * único (valor ±1 centavo, até 10 dias, chave livre).
   */
  planAdoption(
    accountKind: StatementAccountKind,
    incoming: readonly AdoptionLine[],
    existing: readonly AdoptionLine[],
  ): Array<{ incomingId: string; existingId: string; amountDeltaCents: number }>;
  /** Margem (dias) da busca de candidatos em volta das datas que chegam. */
  adoptionSearchDays: number;
  /** Diferença de valor aceita na adoção (centavos): abaixo disso não é "valor mudou". */
  adoptionAmountToleranceCents: number;
  /** Pareia pernas soltas das duas contas (valor/janela; ambíguo → aviso). */
  reconcileTransfers(legs: UnpairedLeg[]): ReconcileOutcome;
  /** `invoiceCycleFor`: período coberto pela fatura com esse vencimento. */
  invoiceCycleFor(
    card: CardCycleConfig,
    dueDate: string,
  ): { periodStart: string; periodEnd: string };
  /** Configuração inicial do cartão criado na 1ª importação de fatura. */
  defaultCardCycle(dueDate: string): CardCycleConfig;
  /** Total, pago, status derivado e composição. */
  invoiceSummary(input: InvoiceSummaryInput): InvoiceSummary;
  /** Mesma normalização de `description_norm` (busca por `q`). */
  normalizeDescription(text: string): string;
}

/** Rejeição do arquivo pelo domínio (vira 422 com `code` estável). */
export class ImportRejected extends Error {
  override readonly name = 'ImportRejected';
  readonly code:
    | typeof LedgerErrorCode.IMPORT_FORMAT_UNKNOWN
    | typeof LedgerErrorCode.IMPORT_INVALID
    | typeof LedgerErrorCode.IMPORT_DUE_DATE_REQUIRED;
  readonly details?: unknown;

  constructor(code: ImportRejected['code'], message: string, details?: unknown) {
    super(message);
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

// ---------------------------------------------------------------------------------------------
// Adaptador sobre `@yufin/domain`

/** `StatementParseError.code` → código estável da API (o código do domínio vai em `details`). */
function rejectFromParse(err: StatementParseError): ImportRejected {
  const code =
    err.code === 'UNKNOWN_FORMAT'
      ? LedgerErrorCode.IMPORT_FORMAT_UNKNOWN
      : err.code === 'DUE_DATE_REQUIRED'
        ? LedgerErrorCode.IMPORT_DUE_DATE_REQUIRED
        : LedgerErrorCode.IMPORT_INVALID;
  return new ImportRejected(code, err.message, {
    parseCode: err.code,
    ...(err.line === undefined ? {} : { line: err.line }),
  });
}

function toCycleConfig(card: CardCycleConfig, dueDate: string): InvoiceCycleConfig {
  const dueDay = card.dueDay ?? defaultCardCycleFor(parseCivilDate(dueDate)).dueDay;
  if (card.cycleStrategy === 'dueMinusDays' && card.cycleDays !== null) {
    return { strategy: 'dueMinusDays', dueDay, closingOffsetDays: card.cycleDays };
  }
  return { strategy: 'calendarMonth', dueDay };
}

/** Aviso de reconciliação/vínculo: ids de linha → número da linha do arquivo, quando houver. */
function toImportWarning(w: ReconcileWarning, lineOf?: (id: string) => number | undefined) {
  const line = w.lineIds.map((id) => lineOf?.(id)).find((l) => l !== undefined);
  return { code: w.code, message: w.message, ...(line === undefined ? {} : { line }) };
}

type Incoming = IncomingLine & { readonly entryIndex: number };
type Existing = ExistingImportedLine & { readonly rowId: string };

export const nubankImportDomain: ImportDomain = {
  prepareImport(input) {
    let prepared: PreparedEntry[];
    let statement: ReturnType<typeof parseStatement>;
    try {
      statement = parseStatement({
        content: input.content,
        fileName: input.fileName,
        format: input.format,
        ...(input.dueDate === undefined ? {} : { dueDate: parseCivilDate(input.dueDate) }),
        maxChars: IMPORT_MAX_CONTENT_CHARS,
        maxEntries: IMPORT_MAX_LINES,
      });
      prepared = prepareEntries(statement);
    } catch (err) {
      if (err instanceof StatementParseError) throw rejectFromParse(err);
      throw err;
    }

    // IOF/estorno → compra: ids = índice da entrada no arquivo.
    const related = linkRelatedLines(
      prepared.map((e, i) => ({
        id: String(i),
        date: e.date,
        amountCents: e.amountCents,
        description: e.description,
      })),
    );
    const relatedOf = new Map(related.links.map((l) => [Number(l.lineId), Number(l.relatedId)]));
    const lineOf = (id: string) => prepared[Number(id)]?.line;

    const entries: ImportEntry[] = prepared.map((e, i) => ({
      line: e.line,
      date: e.date,
      amountCents: e.amountCents,
      descriptionRaw: e.description,
      descriptionNorm: e.classification.normalized.key,
      kind: e.classification.kind,
      lineClass: e.classification.lineClass,
      installment: e.installment
        ? { index: e.installment.number, count: e.installment.count }
        : null,
      idempotencyKey: e.idempotencyKey,
      relatedEntryIndex: relatedOf.get(i) ?? null,
    }));
    return {
      format: statement.format,
      accountKind: statement.entity,
      dueDate: statement.format === 'nubank_card_csv' ? statement.dueDate : null,
      entries,
      balanceAnchor: statement.format === 'nubank_card_csv' ? null : statement.ledgerBalance,
      warnings: [
        ...statement.warnings.map((w) => ({
          code: w.code,
          message: w.message,
          ...(w.line === undefined ? {} : { line: w.line }),
        })),
        ...related.warnings.map((w) => toImportWarning(w, lineOf)),
      ],
    };
  },

  planImport({ mode, existing, entries }) {
    const incoming: Incoming[] = entries.map((e, i) => ({
      entryIndex: i,
      idempotencyKey: e.idempotencyKey,
      date: e.date as CivilDate,
      amountCents: cents(e.amountCents),
      description: e.descriptionRaw,
      ...(e.installment
        ? { installment: { number: e.installment.index, count: e.installment.count } }
        : {}),
    }));
    const current: Existing[] = existing.map((x) => ({
      id: x.id,
      rowId: x.id,
      idempotencyKey: x.idempotencyKey,
      date: x.date as CivilDate,
      amountCents: cents(x.amountCents),
      description: x.descriptionRaw,
      installment: x.installment
        ? { number: x.installment.index, count: x.installment.count }
        : null,
      deleted: x.deletedReason !== null,
      deletedReason: x.deletedReason,
    }));
    const plan = planStatementImport(incoming, current, { removeMissing: mode === 'replace' });
    const matched = (m: { existing: Existing; incoming: Incoming }) => ({
      id: m.existing.rowId,
      entry: m.incoming.entryIndex,
    });
    return {
      insert: plan.insert.map((i) => i.entryIndex),
      restore: plan.restore.map(matched),
      update: plan.update.map(matched),
      unchanged: plan.unchanged.map(matched),
      remove: plan.remove.map((e) => e.rowId),
      skippedUserDeleted: plan.skippedUserDeleted.map(matched),
    };
  },

  planAdoption(accountKind, incoming, existing) {
    const line = (l: AdoptionLine) => ({
      accountId: '',
      date: l.date as CivilDate,
      amountCents: cents(l.amountCents),
      key: merchantKey(l.description, accountKind),
      ...(l.installment
        ? { installment: { number: l.installment.index, count: l.installment.count } }
        : {}),
    });
    const plan = planAdoption(
      incoming.map((l) => ({ ...line(l), externalId: l.id })),
      existing.map((l) => ({ ...line(l), id: l.id, externalId: null })),
    );
    return plan.adopt.map((a) => ({
      incomingId: a.externalId,
      existingId: a.transactionId,
      amountDeltaCents: a.amountDeltaCents,
    }));
  },
  adoptionSearchDays: Math.max(
    DEFAULT_ADOPTION_OPTIONS.installmentWindowDays,
    DEFAULT_ADOPTION_OPTIONS.dateToleranceDays,
    DEFAULT_ADOPTION_OPTIONS.uniqueWindowDays,
  ),
  adoptionAmountToleranceCents: DEFAULT_ADOPTION_OPTIONS.amountToleranceCents,

  reconcileTransfers(legs) {
    const out = reconcileTransfers(
      legs.map((l) => ({
        id: l.id,
        entity: l.accountKind,
        date: l.date as CivilDate,
        amountCents: cents(l.amountCents),
        lineClass: l.lineClass,
      })),
    );
    return {
      pairs: out.pairs.map((p) => [p.checkingLegId, p.cardLegId] as [string, string]),
      warnings: out.warnings.map((w) => toImportWarning(w)),
    };
  },

  invoiceCycleFor(card, dueDate) {
    const period = invoicePeriodForDue(parseCivilDate(dueDate), toCycleConfig(card, dueDate));
    return { periodStart: period.periodStart, periodEnd: period.periodEnd };
  },

  defaultCardCycle(dueDate) {
    const cfg = defaultCardCycleFor(parseCivilDate(dueDate));
    return {
      cycleStrategy: cfg.strategy,
      cycleDays: cfg.strategy === 'dueMinusDays' ? cfg.closingOffsetDays : null,
      dueDay: cfg.dueDay,
    };
  },

  invoiceSummary(input) {
    const totals = invoiceTotals(
      input.lines.map((l) => ({
        amountCents: cents(l.amountCents),
        kind: l.kind,
        lineClass: l.lineClass,
      })),
    );
    const paidCents: Cents = sumCents(input.payments.map((p) => cents(p.amountCents)));
    const status = invoiceStatus(
      {
        periodStart: parseCivilDate(input.periodStart),
        periodEnd: parseCivilDate(input.periodEnd),
        totalCents: totals.totalCents,
        paidCents,
      },
      parseCivilDate(input.today),
      INVOICE_PAYMENT_TOLERANCE_CENTS,
    );
    return { totalCents: totals.totalCents, paidCents, status, composition: totals.composition };
  },

  /** Busca: mesma dobra (caixa/acentos/espaços) usada na `description_norm`. */
  normalizeDescription: (text) => foldText(text),
};

/** Porta usada pelos serviços. */
export const importDomain: ImportDomain = nubankImportDomain;
