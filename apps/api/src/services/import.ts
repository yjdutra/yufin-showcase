import { createHash } from 'node:crypto';
import {
  type AccountKind,
  ApiError,
  type CreateImportBodySchema,
  IMPORT_MAX_LINES,
  type ImportBatch,
  type ImportBatchPage,
  type ImportCounts,
  type ImportResult,
  type ImportWarning,
  LedgerErrorCode,
  type ListImportsQuerySchema,
  type StatementAccountKind,
} from '@yufin/contracts';
import { addDays, parseCivilDate } from '@yufin/domain';
import { and, desc, eq, inArray, isNotNull, isNull, notInArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Caller } from '../caller.ts';
import type { Db } from '../db/client.ts';
import { newId } from '../db/ids.ts';
import {
  type AccountRow,
  accounts,
  balanceSnapshots,
  type InvoiceRow,
  importBatches,
  invoices,
  operations,
  transactions,
} from '../db/schema/index.ts';
import { withOperation } from '../db/with-operation.ts';
import { ErrorCode } from '../http/error-handler.ts';
import { asStatementKind, statementKindColumn } from './account-kind.ts';
import { linkMerchants, recategorize } from './categorization.ts';
import { type CategoryDomain, categoryDomain } from './category-domain.ts';
import { decodeCursor, encodeCursor } from './cursor.ts';
import {
  type ExistingImported,
  type ImportDomain,
  type ImportEntry,
  ImportRejected,
  type PreparedImport,
} from './import-domain.ts';
import { notFound } from './ledger-read.ts';

export type ParsedCreateImport = z.output<typeof CreateImportBodySchema>;
export type ParsedListImports = z.output<typeof ListImportsQuerySchema>;

/** Nomes das contas criadas automaticamente na 1ª importação. */
export const AUTO_ACCOUNT_NAMES: Record<StatementAccountKind, string> = {
  checking: 'Nubank Conta',
  credit_card: 'Nubank Cartão',
};

/** Chave do lock que serializa importações (criação de conta/fatura e reconciliação). */
const IMPORT_LOCK = 'yufin.import';

/** Lote de INSERT (evita estourar o limite de parâmetros do protocolo). */
export const INSERT_CHUNK = 200;

class DryRunRollback extends Error {
  readonly result: ImportResult;
  constructor(result: ImportResult) {
    super('dry run');
    this.result = result;
  }
}

/**
 * Importa um arquivo (ADR 0013). Orquestra, numa única `withOperation` (`imports.create`):
 * detectar/parsear (domínio) → resolver ou criar conta → resolver ou criar fatura (CSV do cartão)
 * → plano de diff (domínio) → aplicar → âncora de saldo (OFX) → reconciliar transferências
 * (domínio) → gravar o `import_batches`. Em `dryRun` roda o mesmo caminho e desfaz a transação.
 */
export async function importStatement(
  db: Db,
  caller: Caller,
  body: ParsedCreateImport,
  domain: ImportDomain,
  catDomain: CategoryDomain = categoryDomain,
): Promise<ImportResult> {
  const lineCount = countLines(body.content);
  if (lineCount > IMPORT_MAX_LINES + 1) {
    throw new ApiError(
      422,
      LedgerErrorCode.IMPORT_INVALID,
      `Arquivo com ${lineCount} linhas; o máximo é ${IMPORT_MAX_LINES} por arquivo.`,
      { lines: lineCount, max: IMPORT_MAX_LINES },
    );
  }

  let prepared: PreparedImport;
  try {
    prepared = domain.prepareImport({
      fileName: body.fileName,
      content: body.content,
      format: body.format,
      dueDate: body.dueDate,
    });
  } catch (err) {
    if (err instanceof ImportRejected) throw new ApiError(422, err.code, err.message, err.details);
    throw err;
  }
  if (prepared.entries.length > IMPORT_MAX_LINES) {
    throw new ApiError(422, LedgerErrorCode.IMPORT_INVALID, 'Arquivo com linhas demais.', {
      entries: prepared.entries.length,
      max: IMPORT_MAX_LINES,
    });
  }
  const sha256 = createHash('sha256').update(body.content, 'utf8').digest('hex');

  try {
    const { result, operationId } = await withOperation(
      db,
      caller,
      { action: 'imports.create' },
      async (tx, opId) => {
        const res = await applyImport(tx, opId, body, prepared, sha256, domain, catDomain);
        if (body.dryRun) throw new DryRunRollback({ ...res, batchId: null, operationId: null });
        return res;
      },
    );
    return { ...result, operationId };
  } catch (err) {
    if (err instanceof DryRunRollback) return err.result;
    throw err;
  }
}

async function applyImport(
  tx: Db,
  operationId: string,
  body: ParsedCreateImport,
  prepared: PreparedImport,
  sha256: string,
  domain: ImportDomain,
  catDomain: CategoryDomain,
): Promise<ImportResult> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${IMPORT_LOCK}))`);
  const warnings: ImportWarning[] = [...prepared.warnings];

  // 1. Conta.
  const { account, created: accountCreated } = await resolveAccount(
    tx,
    prepared,
    body.accountId,
    domain,
  );

  // 2. Fatura (só CSV do cartão; o vencimento vem do arquivo).
  let invoice: { row: InvoiceRow; created: boolean } | null = null;
  if (prepared.format === 'nubank_card_csv') {
    if (prepared.dueDate === null) {
      throw new ApiError(
        422,
        LedgerErrorCode.IMPORT_DUE_DATE_REQUIRED,
        'Fatura sem vencimento: renomeie para Nubank_AAAA-MM-DD.csv ou informe dueDate.',
      );
    }
    invoice = await resolveInvoice(tx, account, prepared.dueDate, domain);
  }

  // 3. Lote (antes dos lançamentos: FK `import_batch_id`). Contagens finais no fim.
  const batchId = newId();
  const dates = prepared.entries.map((e) => e.date).sort();
  const fileSum = prepared.entries.reduce((s, e) => s + e.amountCents, 0);
  await tx.insert(importBatches).values({
    id: batchId,
    operationId,
    accountId: account.id,
    invoiceId: invoice?.row.id ?? null,
    fileName: body.fileName,
    format: prepared.format,
    contentSha256: sha256,
    entries: prepared.entries.length,
    sumCents: fileSum,
    firstDate: dates[0] ?? null,
    lastDate: dates.at(-1) ?? null,
    counts: emptyCounts(),
    warnings: [],
  });

  // 4. Plano de diff (domínio) contra o que já existe (inclui apagados: a chave não tem filtro).
  const mode = invoice ? 'replace' : 'additive';
  const existing = await loadExisting(tx, account.id, invoice?.row.id ?? null, prepared.entries);
  const planned = domain.planImport({ mode, existing, entries: prepared.entries });

  // 4b. ADR 0017: a fatura por diff do arquivo nunca remove linha ligada ao Pluggy, e a entrada
  //     nova que casa com um lançamento do Pluggy ainda sem chave o adota (sem duplicar).
  const remove = await withoutExternal(tx, planned.remove);
  const adoption = await adoptPluggyLines(
    tx,
    account,
    planned.insert.map((i) => ({ index: i, entry: entryAt(prepared, i) })),
    domain,
  );
  const plan = {
    ...planned,
    remove,
    insert: planned.insert.filter((i) => !adoption.has(i)),
  };

  // 5. Aplicar.
  const idByEntry = new Map<number, string>(adoption);
  for (const m of [
    ...plan.restore,
    ...plan.update,
    ...plan.unchanged,
    ...plan.skippedUserDeleted,
  ]) {
    idByEntry.set(m.entry, m.id);
  }
  for (const i of plan.insert) idByEntry.set(i, newId());
  const relatedOf = (e: ImportEntry): string | null =>
    e.relatedEntryIndex === null ? null : (idByEntry.get(e.relatedEntryIndex) ?? null);

  const inserts = plan.insert.map((i) => {
    const e = entryAt(prepared, i);
    return {
      id: idByEntry.get(i) as string,
      accountId: account.id,
      invoiceId: invoice?.row.id ?? null,
      importBatchId: batchId,
      ...entryColumns(e),
      relatedTransactionId: null as string | null,
    };
  });
  for (let k = 0; k < inserts.length; k += INSERT_CHUNK) {
    await tx.insert(transactions).values(inserts.slice(k, k + INSERT_CHUNK));
  }
  // `related_transaction_id` depois de todos inseridos (a FK aponta para a mesma tabela).
  for (const i of plan.insert) {
    const related = relatedOf(entryAt(prepared, i));
    if (related !== null) {
      await tx
        .update(transactions)
        .set({ relatedTransactionId: related })
        .where(eq(transactions.id, idByEntry.get(i) as string));
    }
  }

  // Adotadas: a linha do Pluggy passa a ter os dados do arquivo (data, texto, chave, fatura).
  const adoptedIds: string[] = [];
  for (const [entry, id] of adoption) {
    const e = entryAt(prepared, entry);
    adoptedIds.push(id);
    await tx
      .update(transactions)
      .set({
        ...entryColumns(e),
        invoiceId: invoice?.row.id ?? null,
        importBatchId: batchId,
        relatedTransactionId: relatedOf(e),
        ...(e.kind === 'transfer' ? {} : { transferId: null }),
        version: sql`${transactions.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(transactions.id, id));
  }

  for (const { id, entry } of plan.restore) {
    const e = entryAt(prepared, entry);
    await tx
      .update(transactions)
      .set({
        ...entryColumns(e),
        invoiceId: invoice?.row.id ?? null,
        importBatchId: batchId,
        relatedTransactionId: relatedOf(e),
        transferId: null,
        deletedAt: null,
        deletedReason: null,
        version: sql`${transactions.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(transactions.id, id));
  }

  for (const { id, entry } of plan.update) {
    const e = entryAt(prepared, entry);
    // Mantém categoria, notas, pareamento e `kind` decidido pelo usuário; atualiza o que a chave
    // não cobre (data da parcela redatada, texto, classificação).
    await tx
      .update(transactions)
      .set({
        date: e.date,
        amountCents: e.amountCents,
        descriptionRaw: e.descriptionRaw,
        descriptionNorm: e.descriptionNorm,
        lineClass: e.lineClass,
        installmentNumber: e.installment?.index ?? null,
        installmentCount: e.installment?.count ?? null,
        relatedTransactionId: relatedOf(e),
        version: sql`${transactions.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(transactions.id, id));
  }

  if (plan.remove.length > 0) {
    // Perna de transferência que sumiu: a outra perna fica solta.
    const removed = await tx
      .select({ id: transactions.id, transferId: transactions.transferId })
      .from(transactions)
      .where(inArray(transactions.id, plan.remove));
    const transferIds = removed.flatMap((r) => (r.transferId === null ? [] : [r.transferId]));
    if (transferIds.length > 0) {
      await tx
        .update(transactions)
        .set({
          transferId: null,
          version: sql`${transactions.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            inArray(transactions.transferId, transferIds),
            notInArray(transactions.id, plan.remove),
          ),
        );
    }
    await tx
      .update(transactions)
      .set({
        deletedAt: sql`now()`,
        deletedReason: 'import_replaced',
        transferId: null,
        version: sql`${transactions.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(inArray(transactions.id, plan.remove), isNull(transactions.deletedAt)));
  }

  // 6. Âncora de saldo (OFX `LEDGERBAL`).
  if (prepared.balanceAnchor !== null) {
    await upsertAnchor(tx, account.id, prepared.balanceAnchor, batchId);
  }

  // 7–8. Reconciliação, entidades e categoria efetiva (compartilhado com a sincronização).
  const touched = [
    ...plan.insert.map((i) => idByEntry.get(i) as string),
    ...plan.restore.map((m) => m.id),
    ...adoptedIds,
  ];
  const matched = [...plan.update, ...plan.unchanged].map((m) => m.id);
  const post = await finishLedgerWrite(tx, { touched, matched }, domain, catDomain);
  warnings.push(...post.warnings);

  // 9. Contagens finais no lote.
  const counts: ImportCounts = {
    inserted: plan.insert.length,
    restored: plan.restore.length,
    updated: plan.update.length,
    unchanged: plan.unchanged.length,
    removed: plan.remove.length,
    skippedUserDeleted: plan.skippedUserDeleted.length,
    reconciled: post.reconciled,
    categorized: post.categorized,
    merchantsCreated: post.merchantsCreated,
    adopted: adoptedIds.length,
  };
  await tx.update(importBatches).set({ counts, warnings }).where(eq(importBatches.id, batchId));

  return {
    dryRun: body.dryRun,
    format: prepared.format,
    account: {
      id: account.id,
      kind: asStatementKind(account.kind),
      name: account.name,
      created: accountCreated,
    },
    invoice: invoice
      ? {
          id: invoice.row.id,
          dueDate: invoice.row.dueDate,
          periodStart: invoice.row.periodStart,
          periodEnd: invoice.row.periodEnd,
          created: invoice.created,
        }
      : null,
    file: {
      entries: prepared.entries.length,
      sumCents: fileSum,
      firstDate: dates[0] ?? null,
      lastDate: dates.at(-1) ?? null,
    },
    balanceAnchor: prepared.balanceAnchor,
    counts,
    warnings,
    batchId,
    operationId,
  };
}

function entryAt(prepared: PreparedImport, index: number): ImportEntry {
  const e = prepared.entries[index];
  if (e === undefined) throw new Error(`plano de importação aponta para a entrada ${index}`);
  return e;
}

function entryColumns(e: ImportEntry) {
  return {
    date: e.date,
    amountCents: e.amountCents,
    descriptionRaw: e.descriptionRaw,
    descriptionNorm: e.descriptionNorm,
    kind: e.kind,
    lineClass: e.lineClass,
    installmentNumber: e.installment?.index ?? null,
    installmentCount: e.installment?.count ?? null,
    idempotencyKey: e.idempotencyKey,
  };
}

/** Ids de `ids` que **não** estão ligados ao Pluggy (ADR 0017: esses nunca saem por diff). */
async function withoutExternal(tx: Db, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const linked = await selectInChunks(tx, ids, (part) =>
    tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(inArray(transactions.id, part), isNotNull(transactions.externalId))),
  );
  const skip = new Set(linked.map((r) => r.id));
  return ids.filter((id) => !skip.has(id));
}

/**
 * Adoção inversa (ADR 0017): entradas novas do arquivo × lançamentos vivos do Pluggy ainda sem
 * chave de idempotência, na mesma conta (critério do domínio: data + valor, depois folga de dias
 * com candidato único). Devolve índice da entrada → id da linha adotada.
 */
async function adoptPluggyLines(
  tx: Db,
  account: AccountRow,
  items: ReadonlyArray<{ index: number; entry: ImportEntry }>,
  domain: ImportDomain,
): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (items.length === 0) return out;
  const dates = items.map((i) => i.entry.date).sort();
  const from = shiftCivilDate(dates[0] as string, -domain.adoptionSearchDays);
  const to = shiftCivilDate(dates.at(-1) as string, domain.adoptionSearchDays);
  const candidates = await tx
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, account.id),
        eq(transactions.externalSource, 'pluggy'),
        isNull(transactions.idempotencyKey),
        isNull(transactions.deletedAt),
        sql`${transactions.date} between ${from} and ${to}`,
      ),
    )
    .for('update');
  if (candidates.length === 0) return out;
  const pairs = domain.planAdoption(
    asStatementKind(account.kind),
    items.map((i) => ({
      id: String(i.index),
      date: i.entry.date,
      amountCents: i.entry.amountCents,
      description: i.entry.descriptionRaw,
      installment: i.entry.installment,
    })),
    candidates.map((r) => ({
      id: r.id,
      date: r.date,
      amountCents: r.amountCents,
      description: r.descriptionRaw,
      installment:
        r.installmentNumber !== null && r.installmentCount !== null
          ? { index: r.installmentNumber, count: r.installmentCount }
          : null,
    })),
  );
  for (const p of pairs) out.set(Number(p.incomingId), p.existingId);
  return out;
}

/** Soma `days` a uma data civil `YYYY-MM-DD`. */
export function shiftCivilDate(date: string, days: number): string {
  return addDays(parseCivilDate(date), days);
}

export interface LedgerWriteScope {
  /** Linhas novas, restauradas, adotadas ou com texto alterado: (re)ligam entidade e categoria. */
  touched: readonly string[];
  /** Linhas casadas sem mudança: só ganham entidade se ainda não têm (legado pré-0006). */
  matched: readonly string[];
}

export interface LedgerWriteOutcome {
  /** Transferências pareadas agora. */
  reconciled: number;
  warnings: ImportWarning[];
  /** Linhas de `touched` (`regular`) que terminaram com categoria. */
  categorized: number;
  merchantsCreated: number;
}

/**
 * Fecho comum de toda escrita de lançamentos importados (arquivo ou Pluggy), dentro da operação e
 * sob o lock do livro-razão: reconcilia transferências soltas nas duas contas (domínio), liga
 * entidades e recalcula a categoria efetiva (Marco B; manual nunca muda).
 */
export async function finishLedgerWrite(
  tx: Db,
  scope: LedgerWriteScope,
  domain: ImportDomain,
  catDomain: CategoryDomain,
): Promise<LedgerWriteOutcome> {
  const legs = await tx
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      accountKind: statementKindColumn(),
      date: transactions.date,
      amountCents: transactions.amountCents,
      lineClass: transactions.lineClass,
    })
    .from(transactions)
    .innerJoin(accounts, eq(accounts.id, transactions.accountId))
    .where(
      and(
        eq(transactions.kind, 'transfer'),
        isNull(transactions.transferId),
        isNull(transactions.deletedAt),
        isNull(accounts.deletedAt),
      ),
    );
  const reconcile = domain.reconcileTransfers(legs);
  for (const [a, b] of reconcile.pairs) {
    await tx
      .update(transactions)
      .set({
        transferId: newId(),
        version: sql`${transactions.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(and(inArray(transactions.id, [a, b]), isNull(transactions.transferId)));
  }

  const touched = [...new Set(scope.touched)];
  const linkRows = await selectInChunks(tx, [...touched, ...scope.matched], (ids) =>
    tx
      .select({
        id: transactions.id,
        descriptionRaw: transactions.descriptionRaw,
        merchantId: transactions.merchantId,
        categoryId: transactions.categoryId,
        accountKind: accounts.kind,
      })
      .from(transactions)
      .innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(and(inArray(transactions.id, ids), isNull(transactions.deletedAt))),
  );
  const touchedSet = new Set(touched);
  const toLink = linkRows.filter((r) => touchedSet.has(r.id) || r.merchantId === null);
  const linked = await linkMerchants(
    tx,
    toLink.map((r) => ({
      id: r.id,
      descriptionRaw: r.descriptionRaw,
      merchantId: r.merchantId,
      accountKind: asStatementKind(r.accountKind),
    })),
    catDomain,
  );
  const recompute = new Set([
    ...touched,
    ...linked.changedIds,
    ...linkRows.filter((r) => r.categoryId === null).map((r) => r.id),
  ]);
  for (const ids of chunks([...recompute], 500)) {
    await recategorize(tx, inArray(transactions.id, ids), catDomain);
  }
  const categorized = await selectInChunks(tx, touched, (ids) =>
    tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        and(
          inArray(transactions.id, ids),
          eq(transactions.kind, 'regular'),
          isNotNull(transactions.categoryId),
        ),
      ),
  );
  return {
    reconciled: reconcile.pairs.length,
    warnings: reconcile.warnings,
    categorized: categorized.length,
    merchantsCreated: linked.created,
  };
}

export async function resolveAccount(
  tx: Db,
  prepared: Pick<PreparedImport, 'accountKind' | 'dueDate'>,
  accountId: string | undefined,
  domain: ImportDomain,
): Promise<{ account: AccountRow; created: boolean }> {
  if (accountId !== undefined) {
    const [row] = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.id, accountId), isNull(accounts.deletedAt)))
      .for('update');
    if (!row) throw notFound('Conta');
    if (row.kind !== prepared.accountKind) {
      throw new ApiError(
        422,
        LedgerErrorCode.IMPORT_ACCOUNT_MISMATCH,
        `O arquivo é de ${kindLabel(prepared.accountKind)}, mas a conta informada é ${kindLabel(row.kind)}.`,
      );
    }
    return { account: row, created: false };
  }

  const rows = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.kind, prepared.accountKind), isNull(accounts.deletedAt)));
  if (rows.length > 1) {
    throw new ApiError(
      422,
      LedgerErrorCode.IMPORT_ACCOUNT_AMBIGUOUS,
      `Há mais de uma ${kindLabel(prepared.accountKind)}: informe accountId.`,
      { accountIds: rows.map((r) => r.id) },
    );
  }
  if (rows[0]) return { account: rows[0], created: false };

  // Conta apagada por undo (não há exclusão de conta pelo usuário): volta, para que os lançamentos
  // `deleted_reason = 'undo'` sejam restaurados pela chave em vez de duplicados numa conta nova.
  const [undone] = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.kind, prepared.accountKind), isNotNull(accounts.deletedAt)))
    .orderBy(desc(accounts.deletedAt))
    .limit(1)
    .for('update');
  if (undone) {
    const [restored] = await tx
      .update(accounts)
      .set({ deletedAt: null, version: sql`${accounts.version} + 1`, updatedAt: sql`now()` })
      .where(eq(accounts.id, undone.id))
      .returning();
    return { account: restored as AccountRow, created: false };
  }

  const card =
    prepared.accountKind === 'credit_card' && prepared.dueDate !== null
      ? domain.defaultCardCycle(prepared.dueDate)
      : null;
  const [created] = await tx
    .insert(accounts)
    .values({
      id: newId(),
      kind: prepared.accountKind,
      name: AUTO_ACCOUNT_NAMES[prepared.accountKind],
      isPrimary: true,
      ...(card === null
        ? prepared.accountKind === 'credit_card'
          ? { cycleStrategy: 'calendarMonth' as const }
          : {}
        : { cycleStrategy: card.cycleStrategy, cycleDays: card.cycleDays, dueDay: card.dueDay }),
    })
    .returning();
  return { account: created as AccountRow, created: true };
}

function kindLabel(kind: AccountKind): string {
  return kind === 'credit_card' ? 'cartão' : kind === 'savings' ? 'reserva' : 'conta corrente';
}

export async function resolveInvoice(
  tx: Db,
  account: AccountRow,
  dueDate: string,
  domain: ImportDomain,
): Promise<{ row: InvoiceRow; created: boolean }> {
  // Sem filtro de `deleted_at`: fatura desfeita por undo volta (UNIQUE (account_id, due_date)).
  const [found] = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.accountId, account.id), eq(invoices.dueDate, dueDate)))
    .for('update');
  if (found) {
    if (found.deletedAt === null) return { row: found, created: false };
    const [restored] = await tx
      .update(invoices)
      .set({ deletedAt: null, version: sql`${invoices.version} + 1`, updatedAt: sql`now()` })
      .where(eq(invoices.id, found.id))
      .returning();
    return { row: restored as InvoiceRow, created: false };
  }
  const period = domain.invoiceCycleFor(
    {
      cycleStrategy: account.cycleStrategy ?? 'calendarMonth',
      cycleDays: account.cycleDays,
      dueDay: account.dueDay,
    },
    dueDate,
  );
  const [created] = await tx
    .insert(invoices)
    .values({ id: newId(), accountId: account.id, dueDate, ...period })
    .returning();
  return { row: created as InvoiceRow, created: true };
}

async function loadExisting(
  tx: Db,
  accountId: string,
  invoiceId: string | null,
  entries: ImportEntry[],
): Promise<ExistingImported[]> {
  const keys = entries.map((e) => e.idempotencyKey);
  // Fatura (replace): tudo o que foi importado nela + o que casar pela chave. Conta: só as chaves.
  const scope =
    invoiceId === null
      ? keys.length === 0
        ? sql`false`
        : inArray(transactions.idempotencyKey, keys)
      : keys.length === 0
        ? eq(transactions.invoiceId, invoiceId)
        : sql`(${transactions.invoiceId} = ${invoiceId} or ${inArray(transactions.idempotencyKey, keys)})`;
  const rows = await tx
    .select()
    .from(transactions)
    .where(
      and(eq(transactions.accountId, accountId), isNotNull(transactions.idempotencyKey), scope),
    )
    .for('update');
  return rows.map((r) => ({
    id: r.id,
    idempotencyKey: r.idempotencyKey as string,
    date: r.date,
    amountCents: r.amountCents,
    descriptionRaw: r.descriptionRaw,
    installment:
      r.installmentNumber !== null && r.installmentCount !== null
        ? { index: r.installmentNumber, count: r.installmentCount }
        : null,
    deletedReason: r.deletedReason,
  }));
}

/**
 * Grava (ou atualiza) o snapshot de saldo da conta no dia, por origem (`ofx_ledgerbal` do OFX,
 * `pluggy` da sincronização). Devolve `true` se escreveu algo.
 */
export async function upsertAnchor(
  tx: Db,
  accountId: string,
  anchor: { date: string; cents: number },
  batchId: string | null,
  source: 'ofx_ledgerbal' | 'pluggy' = 'ofx_ledgerbal',
): Promise<boolean> {
  const [found] = await tx
    .select()
    .from(balanceSnapshots)
    .where(
      and(
        eq(balanceSnapshots.accountId, accountId),
        eq(balanceSnapshots.asOf, anchor.date),
        eq(balanceSnapshots.source, source),
      ),
    )
    .for('update');
  if (!found) {
    await tx.insert(balanceSnapshots).values({
      id: newId(),
      accountId,
      asOf: anchor.date,
      balanceCents: anchor.cents,
      source,
      importBatchId: batchId,
    });
    return true;
  }
  if (found.deletedAt === null && found.balanceCents === anchor.cents) return false;
  await tx
    .update(balanceSnapshots)
    .set({
      balanceCents: anchor.cents,
      importBatchId: batchId,
      deletedAt: null,
      version: sql`${balanceSnapshots.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(eq(balanceSnapshots.id, found.id));
  return true;
}

function countLines(content: string): number {
  let n = 1;
  for (let i = 0; i < content.length; i++) if (content.charCodeAt(i) === 10) n++;
  return n;
}

export function emptyCounts(): ImportCounts {
  return {
    inserted: 0,
    restored: 0,
    updated: 0,
    unchanged: 0,
    removed: 0,
    skippedUserDeleted: 0,
    reconciled: 0,
    categorized: 0,
    merchantsCreated: 0,
    adopted: 0,
  };
}

export function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function selectInChunks<T>(
  _tx: Db,
  ids: readonly string[],
  query: (ids: string[]) => Promise<T[]>,
): Promise<T[]> {
  const out: T[] = [];
  for (const part of chunks(ids, 500)) out.push(...(await query(part)));
  return out;
}

// ---------------------------------------------------------------------------------------------
// Listagem

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Importações (inclusive as desfeitas, com `undone`), da mais recente para a mais antiga. */
export async function listImports(db: Db, q: ParsedListImports): Promise<ImportBatchPage> {
  const where = [];
  if (q.accountId !== undefined) where.push(eq(importBatches.accountId, q.accountId));
  if (q.cursor !== undefined) {
    const [id] = decodeCursor(q.cursor, 1) as [string];
    if (!UUID_RE.test(id)) throw new ApiError(400, ErrorCode.BAD_REQUEST, 'Cursor inválido.');
    where.push(sql`${importBatches.id} < ${id}`);
  }
  const rows = await db
    .select({ batch: importBatches, undoneBy: operations.undoneBy })
    .from(importBatches)
    .innerJoin(operations, eq(operations.id, importBatches.operationId))
    .where(and(...where))
    .orderBy(desc(importBatches.id))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  const last = page.at(-1);
  return {
    items: page.map(({ batch, undoneBy }): ImportBatch => {
      const warnings = Array.isArray(batch.warnings) ? batch.warnings : [];
      return {
        id: batch.id,
        operationId: batch.operationId,
        fileName: batch.fileName,
        format: batch.format,
        accountId: batch.accountId,
        invoiceId: batch.invoiceId,
        counts: { ...emptyCounts(), ...(batch.counts as Partial<ImportCounts>) },
        warningCount: warnings.length,
        createdAt: batch.createdAt.toISOString(),
        undone: undoneBy !== null,
      };
    }),
    nextCursor: rows.length > q.limit && last ? encodeCursor([last.batch.id]) : null,
  };
}
