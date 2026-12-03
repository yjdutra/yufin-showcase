import { createHash } from 'node:crypto';
import {
  ApiError,
  type ImportCounts,
  type ImportWarning,
  type StatementAccountKind,
  SYNC_MAX_WARNINGS,
  type SyncCounts,
  SyncErrorCode,
  SyncLastRunSchema,
  type SyncRunResult,
} from '@yufin/contracts';
import { SAO_PAULO } from '@yufin/domain';
import { and, desc, eq, inArray, isNotNull, isNull, max, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Caller } from '../caller.ts';
import type { Db } from '../db/client.ts';
import { newId } from '../db/ids.ts';
import {
  type AccountRow,
  accounts,
  importBatches,
  settings,
  transactions,
} from '../db/schema/index.ts';
import { withOperation } from '../db/with-operation.ts';
import type {
  PluggyAccount,
  PluggyBill,
  PluggyClient,
  PluggyInvestment,
  PluggyItem,
  PluggyTransaction,
} from '../integrations/pluggy/client.ts';
import { PluggyError } from '../integrations/pluggy/client.ts';
import { asStatementKind } from './account-kind.ts';
import { lockLedger } from './categorization.ts';
import type { CategoryDomain } from './category-domain.ts';
import {
  chunks,
  emptyCounts,
  finishLedgerWrite,
  INSERT_CHUNK,
  resolveAccount,
  resolveInvoice,
  shiftCivilDate,
  upsertAnchor,
} from './import.ts';
import type { CardCycleConfig, ImportDomain } from './import-domain.ts';
import { todayAt } from './ledger-read.ts';
import type { SyncDomain, SyncLine } from './sync-domain.ts';
import { normalizeInstant } from './zoned-time.ts';

/**
 * Sincronização com o MeuPluggy (Etapa 05, ADR 0017).
 *
 * `runPluggySync` = busca no Pluggy **fora** da transação → uma operação desfazível (`sync.run`,
 * canal do caller) que trava (`pg_try_advisory_xact_lock`), adota/insere/atualiza/restaura os
 * lançamentos (sempre aditivo: nunca remove por ausência), grava snapshots `pluggy`, o limite do
 * cartão, um `import_batches` (`format: pluggy`) por conta e fecha com reconciliação, entidades e
 * categorias (`finishLedgerWrite`, o mesmo fecho da importação de arquivo). Sem mudança ou em
 * `dryRun`, a transação é desfeita (nada gravado, `operationId` nulo).
 *
 * O estado (`settings['sync.pluggy']`) é gravado à parte por `recordSyncState`, numa operação
 * `sync.status` fora do undo: assim desfazer uma sincronização não mexe no estado e uma execução
 * seguinte não bloqueia o undo da anterior por tocar a mesma linha de `settings`.
 */

export const SYNC_SETTINGS_KEY = 'sync.pluggy';
export const SYNC_RUN_ACTION = 'sync.run';
export const SYNC_STATUS_ACTION = 'sync.status';
/** Ator das execuções do agendador (canal `system`). */
export const SYNC_ACTOR = 'pluggy-sync';
const SYNC_LOCK = 'yufin.sync.pluggy';
/**
 * Margem (dias) depois do início da janela para dizer que um lançamento já ligado "sumiu" do
 * Pluggy: o filtro do Pluggy usa a data da transação, e a linha do cartão guarda a `billPostDate`
 * (alguns dias depois, no lançamento tardio).
 */
const VANISHED_MARGIN_DAYS = 5;

/** Status do item que exigem o Yuri renovar a conexão no MeuPluggy. */
const CONSENT_STATUSES = new Set(['LOGIN_ERROR', 'WAITING_USER_INPUT']);

// ---------------------------------------------------------------------------------------------
// Estado em `settings`

const AccountMapEntrySchema = z.object({
  role: z.enum(['checking', 'credit_card']),
  pluggyAccountId: z.string(),
  accountId: z.string(),
});

/** Valor gravado em `settings['sync.pluggy']` (sem segredo; código de erro, nunca texto cru). */
export const StoredSyncStateSchema = z.object({
  lastRun: SyncLastRunSchema.nullable().catch(null),
  /** Instantes: normalizados na leitura (valor antigo ou inválido vira ISO UTC ou `null`, nunca 500). */
  lastSuccessAt: z.unknown().transform(normalizeInstant),
  /** Fim da janela (data civil) da última execução bem-sucedida: base da próxima janela. */
  lastSuccessDate: z.string().nullable().catch(null),
  consentExpiresAt: z.unknown().transform(normalizeInstant),
  itemStatus: z.string().nullable().catch(null),
  accountMap: z.array(AccountMapEntrySchema).catch([]),
});
export type StoredSyncState = z.infer<typeof StoredSyncStateSchema>;

export const EMPTY_SYNC_STATE: StoredSyncState = {
  lastRun: null,
  lastSuccessAt: null,
  lastSuccessDate: null,
  consentExpiresAt: null,
  itemStatus: null,
  accountMap: [],
};

export async function readSyncState(db: Db): Promise<StoredSyncState> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.key, SYNC_SETTINGS_KEY), isNull(settings.deletedAt)));
  if (!row) return EMPTY_SYNC_STATE;
  const parsed = StoredSyncStateSchema.safeParse(row.value);
  return parsed.success ? parsed.data : EMPTY_SYNC_STATE;
}

/** Grava o estado numa operação própria (`sync.status`, fora do undo). */
export async function recordSyncState(
  db: Db,
  caller: Caller,
  state: StoredSyncState,
): Promise<void> {
  await withOperation(db, caller, { action: SYNC_STATUS_ACTION }, async (tx) => {
    await tx
      .insert(settings)
      .values({ key: SYNC_SETTINGS_KEY, value: state })
      .onConflictDoUpdate({
        target: settings.key,
        set: {
          value: state,
          deletedAt: null,
          version: sql`${settings.version} + 1`,
          updatedAt: sql`now()`,
        },
      });
  });
}

/** Data civil do lançamento mais recente vindo do Pluggy (vivo). */
export async function lastPluggyTransactionDate(db: Db): Promise<string | null> {
  const [row] = await db
    .select({ last: max(transactions.date) })
    .from(transactions)
    .where(and(eq(transactions.externalSource, 'pluggy'), isNull(transactions.deletedAt)));
  return row?.last ?? null;
}

// ---------------------------------------------------------------------------------------------
// Busca (fora da transação)

/** O que foi lido do Pluggy numa execução. */
export interface PluggyFetch {
  item: PluggyItem;
  bank: { account: PluggyAccount; txs: PluggyTransaction[] } | null;
  card: { account: PluggyAccount; txs: PluggyTransaction[]; bills: PluggyBill[] } | null;
  investments: PluggyInvestment[];
  warnings: ImportWarning[];
}

/** Observações feitas mesmo quando a execução falha (vão para o estado). */
export interface SyncObservation {
  itemStatus?: string | null;
  consentExpiresAt?: string | null;
}

async function fetchFromPluggy(
  client: PluggyClient,
  itemId: string,
  window: { from: string; to: string },
  now: Date,
  observe: SyncObservation,
): Promise<PluggyFetch> {
  const item = await client.getItem(itemId);
  observe.itemStatus = item.status;
  // Texto livre do Pluggy (pode vir sem fuso ou só data): normalizado para ISO UTC; inválido → null.
  const consentExpiresAt = normalizeInstant(item.consentExpiresAt);
  observe.consentExpiresAt = consentExpiresAt;
  if (CONSENT_STATUSES.has(item.status.toUpperCase())) {
    throw new PluggyError('PLUGGY_CONSENT_REQUIRED', '/items/:id');
  }
  const consentMs = consentExpiresAt ? Date.parse(consentExpiresAt) : Number.NaN;
  if (Number.isFinite(consentMs) && consentMs <= now.getTime()) {
    throw new PluggyError('PLUGGY_CONSENT_REQUIRED', '/items/:id');
  }

  const all = await client.listAccounts(itemId);
  const warnings: ImportWarning[] = [];
  const pick = (type: string): PluggyAccount | null => {
    const list = all.filter((a) => a.type.toUpperCase() === type);
    if (list.length > 1) {
      warnings.push({
        code: 'PLUGGY_EXTRA_ACCOUNT',
        message: `O Pluggy trouxe ${list.length} contas do tipo ${type}; só a primeira é sincronizada.`,
      });
    }
    // Conta corrente antes da poupança, quando houver as duas.
    return (
      list.find((a) => (a.subtype ?? '').toUpperCase() === 'CHECKING_ACCOUNT') ?? list[0] ?? null
    );
  };
  const bankAccount = pick('BANK');
  const cardAccount = pick('CREDIT');

  const query = { dateFrom: window.from, dateTo: window.to };
  const bank = bankAccount
    ? {
        account: bankAccount,
        txs: await client.listTransactions({ accountId: bankAccount.id, ...query }),
      }
    : null;
  const card = cardAccount
    ? {
        account: cardAccount,
        txs: await client.listTransactions({ accountId: cardAccount.id, ...query }),
        bills: await client.listBills(cardAccount.id),
      }
    : null;
  const investments = await client.listInvestments(itemId);
  return { item, bank, card, investments, warnings };
}

// ---------------------------------------------------------------------------------------------
// Execução

export interface RunPluggySyncDeps {
  client: PluggyClient;
  itemId: string;
  domain: SyncDomain;
  importDomain: ImportDomain;
  catDomain: CategoryDomain;
  caller: Caller;
  now: Date;
  dryRun: boolean;
  /** Estado anterior (janela e mapa de contas). */
  state: StoredSyncState;
  /** Preenchido durante a execução (status do item, consentimento), inclusive em erro. */
  observe: SyncObservation;
}

export interface RunPluggySyncOutcome {
  result: SyncRunResult;
  /** Mapa conta Pluggy → conta YuFin usado nesta execução. */
  accountMap: StoredSyncState['accountMap'];
}

class SyncRollback extends Error {
  readonly outcome: RunPluggySyncOutcome;
  constructor(outcome: RunPluggySyncOutcome) {
    super('sync rollback');
    this.outcome = outcome;
  }
}

/** Janela da busca: última sincronização bem-sucedida − sobreposição; nunca antes do corte. */
export function syncWindow(
  state: StoredSyncState,
  today: string,
  domain: Pick<SyncDomain, 'cutoffDate' | 'overlapDays'>,
): { from: string; to: string } {
  const base =
    state.lastSuccessDate === null
      ? domain.cutoffDate
      : shiftCivilDate(state.lastSuccessDate, -domain.overlapDays);
  const from = base < domain.cutoffDate ? domain.cutoffDate : base;
  return { from: from > today ? today : from, to: today };
}

/**
 * Uma execução da sincronização. Lança `PluggyError` (busca) ou `ApiError` (`SYNC_RUNNING`,
 * `SYNC_ACCOUNT_AMBIGUOUS`); quem chama grava o estado.
 */
export async function runPluggySync(
  db: Db,
  deps: RunPluggySyncDeps,
): Promise<RunPluggySyncOutcome> {
  const startedAt = deps.now.toISOString();
  const today = todayAt(deps.now);
  const window = syncWindow(deps.state, today, deps.domain);
  const fetched = await fetchFromPluggy(deps.client, deps.itemId, window, deps.now, deps.observe);

  try {
    const { result, operationId } = await withOperation(
      db,
      deps.caller,
      { action: SYNC_RUN_ACTION },
      async (tx, opId) => {
        const lock = (await tx.execute(
          sql`select pg_try_advisory_xact_lock(hashtext(${SYNC_LOCK})) as ok`,
        )) as unknown as { rows: Array<{ ok: boolean }> };
        if (lock.rows[0]?.ok !== true) {
          throw new ApiError(
            409,
            SyncErrorCode.SYNC_RUNNING,
            'Já há uma sincronização em andamento; tente de novo em instantes.',
          );
        }
        await lockLedger(tx);
        const out = await applySync(tx, opId, fetched, window, startedAt, deps);
        if (deps.dryRun || !out.changed) {
          throw new SyncRollback({
            result: { ...out.result, batchId: null, operationId: null },
            accountMap: out.accountMap,
          });
        }
        return out;
      },
    );
    return {
      result: { ...result.result, operationId, finishedAt: new Date().toISOString() },
      accountMap: result.accountMap,
    };
  } catch (err) {
    if (err instanceof SyncRollback) {
      return {
        result: { ...err.outcome.result, finishedAt: new Date().toISOString() },
        accountMap: err.outcome.accountMap,
      };
    }
    throw err;
  }
}

interface AccountTotals extends SyncCounts {
  reconciled: number;
}

async function applySync(
  tx: Db,
  operationId: string,
  fetched: PluggyFetch,
  window: { from: string; to: string },
  startedAt: string,
  deps: RunPluggySyncDeps,
): Promise<{ result: SyncRunResult; accountMap: StoredSyncState['accountMap']; changed: boolean }> {
  const warnings: ImportWarning[] = [...fetched.warnings];
  const accountMap: StoredSyncState['accountMap'] = [];
  const totals: AccountTotals = { ...zeroCounts(), reconciled: 0 };
  const touched: string[] = [];
  const matched: string[] = [];
  const batches: Array<{ id: string; counts: ImportCounts; warnings: ImportWarning[] }> = [];
  let changed = false;
  const fileName = `Pluggy ${localStamp(deps.now)}`;
  const today = window.to;

  for (const role of ['checking', 'credit_card'] as const) {
    const source = role === 'checking' ? fetched.bank : fetched.card;
    if (source === null) continue;
    const account = await yufinAccountFor(tx, role, source.account.id, deps);
    accountMap.push({ role, pluggyAccountId: source.account.id, accountId: account.id });

    const mapped = deps.domain.mapTransactions(source.txs, role);
    const accountWarnings: ImportWarning[] = [...mapped.warnings];
    // Lote só para a conta que mudou (criado antes da 1ª escrita: FK `import_batch_id`).
    let batchId: string | null = null;
    const ensureBatch = async (): Promise<string> => {
      if (batchId !== null) return batchId;
      const id = newId();
      const sha256 = createHash('sha256')
        .update(JSON.stringify(mapped.lines.map((l) => [l.externalId, l.date, l.amountCents])))
        .digest('hex');
      const dates = mapped.lines.map((l) => l.date).sort();
      await tx.insert(importBatches).values({
        id,
        operationId,
        accountId: account.id,
        invoiceId: null,
        fileName,
        format: 'pluggy',
        contentSha256: sha256,
        entries: mapped.lines.length,
        sumCents: mapped.lines.reduce((sum, l) => sum + l.amountCents, 0),
        firstDate: dates[0] ?? null,
        lastDate: dates.at(-1) ?? null,
        counts: emptyCounts(),
        warnings: [],
      });
      batchId = id;
      return id;
    };

    const card =
      role === 'credit_card' && fetched.card
        ? { bills: fetched.card.bills, cycle: cardCycleOf(account) }
        : null;
    const out = await applyAccountLines(tx, account, ensureBatch, mapped.lines, card, window, deps);
    accountWarnings.push(...out.warnings);
    touched.push(...out.touched);
    matched.push(...out.matched);
    changed ||= out.changed;
    addCounts(totals, out.counts);

    // Saldo (conta corrente) e limite (cartão).
    if (role === 'checking' && typeof source.account.balance === 'number') {
      const cents = deps.domain.amountToCents(source.account.balance);
      const wrote = await upsertAnchor(tx, account.id, { date: today, cents }, null, 'pluggy');
      changed ||= wrote;
    }
    const limit = source.account.creditData?.creditLimit;
    if (role === 'credit_card' && typeof limit === 'number') {
      const cents = deps.domain.amountToCents(limit);
      if (cents >= 0 && account.creditLimitCents !== cents) {
        await tx
          .update(accounts)
          .set({
            creditLimitCents: cents,
            version: sql`${accounts.version} + 1`,
            updatedAt: sql`now()`,
          })
          .where(eq(accounts.id, account.id));
        changed = true;
      }
    }

    if (batchId !== null) {
      batches.push({ id: batchId, counts: toImportCounts(out.counts), warnings: accountWarnings });
    }
    warnings.push(...accountWarnings);
  }

  // Caixinha: soma dos investimentos ativos, na única conta `savings`.
  if (fetched.investments.length > 0) {
    const savings = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.kind, 'savings'), isNull(accounts.deletedAt)));
    const target = savings.length === 1 ? savings[0] : undefined;
    if (target) {
      const cents = deps.domain.caixinhaBalanceCents(fetched.investments);
      const wrote = await upsertAnchor(tx, target.id, { date: today, cents }, null, 'pluggy');
      changed ||= wrote;
    } else {
      warnings.push({
        code: 'SAVINGS_ACCOUNT_UNRESOLVED',
        message:
          savings.length === 0
            ? 'Sem conta Caixinha no YuFin: saldo dos investimentos não gravado.'
            : 'Mais de uma conta Caixinha no YuFin: saldo dos investimentos não gravado.',
      });
    }
  }

  const post = await finishLedgerWrite(tx, { touched, matched }, deps.importDomain, deps.catDomain);
  totals.reconciled = post.reconciled;
  changed ||= post.reconciled > 0 || post.merchantsCreated > 0;
  warnings.push(...post.warnings);
  const first = batches[0];
  if (first) first.warnings.push(...post.warnings);
  for (const b of batches) {
    await tx
      .update(importBatches)
      .set({
        counts: { ...b.counts, ...(b === first ? { reconciled: post.reconciled } : {}) },
        warnings: b.warnings,
      })
      .where(eq(importBatches.id, b.id));
  }

  const counts: SyncCounts = {
    inserted: totals.inserted,
    adopted: totals.adopted,
    updated: totals.updated,
    restored: totals.restored,
    unchanged: totals.unchanged,
    skippedUserDeleted: totals.skippedUserDeleted,
    warnings: warnings.length,
  };
  return {
    changed,
    accountMap,
    result: {
      dryRun: deps.dryRun,
      startedAt,
      finishedAt: startedAt,
      window,
      counts,
      warnings: warnings.slice(0, SYNC_MAX_WARNINGS),
      batchId: first?.id ?? null,
      operationId,
    },
  };
}

/**
 * Conta YuFin de cada conta do Pluggy (ADR 0017): a já ligada (estado), senão a única viva do tipo
 * (no cartão, a principal); nenhuma → cria (ou restaura a desfeita) como a importação; mais de uma
 * conta corrente sem vínculo → `SYNC_ACCOUNT_AMBIGUOUS`.
 */
async function yufinAccountFor(
  tx: Db,
  role: StatementAccountKind,
  pluggyAccountId: string,
  deps: RunPluggySyncDeps,
): Promise<AccountRow> {
  const alive = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.kind, role), isNull(accounts.deletedAt)))
    .orderBy(desc(accounts.isPrimary), accounts.id);
  const stored = deps.state.accountMap.find(
    (m) => m.role === role && m.pluggyAccountId === pluggyAccountId,
  );
  const linked = stored ? alive.find((a) => a.id === stored.accountId) : undefined;
  if (linked) return linked;
  if (alive.length === 1 && alive[0]) return alive[0];
  if (alive.length > 1) {
    const primary = alive.find((a) => a.isPrimary);
    if (role === 'credit_card' && primary) return primary;
    throw new ApiError(
      409,
      SyncErrorCode.SYNC_ACCOUNT_AMBIGUOUS,
      'Há mais de uma conta corrente no YuFin; não sei qual ligar ao Pluggy.',
      { accountIds: alive.map((a) => a.id) },
    );
  }
  const { account } = await resolveAccount(
    tx,
    { accountKind: role, dueDate: null },
    undefined,
    deps.importDomain,
  );
  return account;
}

function cardCycleOf(account: AccountRow): CardCycleConfig {
  return {
    cycleStrategy: account.cycleStrategy ?? 'calendarMonth',
    cycleDays: account.cycleDays,
    dueDay: account.dueDay,
  };
}

interface LineOutcome {
  counts: SyncCounts;
  warnings: ImportWarning[];
  touched: string[];
  matched: string[];
  changed: boolean;
}

/**
 * Aplica as linhas de uma conta (sempre aditivo):
 * 1. já ligadas pelo `external_id` → atualiza (se veio do Pluggy e mudou), só o valor com aviso
 *    (se foi adotada de um arquivo), restaura (undo) ou pula (apagada pelo Yuri);
 * 2. sem vínculo → re-liga a linha já ligada cujo id sumiu do Pluggy (o id pode mudar quando o
 *    lançamento pendente é confirmado; mesma regra da adoção); o que sumiu sem par vira aviso;
 * 3. sem vínculo → adoção (domínio) entre as linhas vivas sem `external_id`; depois entre as
 *    apagadas pelo Yuri (ganham o vínculo e continuam apagadas);
 * 4. o resto → insere.
 *
 * Lançamentos `PENDING` entram como os confirmados: no cartão, são as compras da fatura aberta
 * (nos dados reais, ~27% das linhas; pulá-las atrasaria o gasto do mês até a fatura fechar).
 */
async function applyAccountLines(
  tx: Db,
  account: AccountRow,
  ensureBatch: () => Promise<string>,
  rawLines: readonly SyncLine[],
  card: { bills: readonly PluggyBill[]; cycle: CardCycleConfig } | null,
  window: { from: string; to: string },
  deps: RunPluggySyncDeps,
): Promise<LineOutcome> {
  const counts = zeroCounts();
  const warnings: ImportWarning[] = [];
  const touched: string[] = [];
  const matched: string[] = [];
  let changed = false;

  // Filtro: corte do histórico e ids repetidos (fica o último).
  const byExternal = new Map<string, number>();
  rawLines.forEach((l, i) => {
    if (l.date < deps.domain.cutoffDate) return;
    byExternal.set(l.externalId, i);
  });
  const indexes = [...byExternal.values()].sort((a, b) => a - b);
  const lineAt = (i: number) => rawLines[i] as SyncLine;
  const rowIdByIndex = new Map<number, string>();

  // Fatura de cada linha (só cartão), com cache por vencimento.
  const invoiceByDue = new Map<string, string>();
  const invoiceIdFor = async (line: SyncLine): Promise<string | null> => {
    if (card === null) return null;
    const due = deps.domain.invoiceDueDate(line, card.bills, card.cycle);
    warnings.push(...due.warnings);
    const cached = invoiceByDue.get(due.dueDate);
    if (cached) return cached;
    const { row } = await resolveInvoice(tx, account, due.dueDate, deps.importDomain);
    invoiceByDue.set(due.dueDate, row.id);
    return row.id;
  };

  // 1. Já ligadas.
  const externalIds = indexes.map((i) => lineAt(i).externalId);
  const existing = new Map<
    string,
    {
      row: typeof transactions.$inferSelect;
      fromPluggy: boolean;
    }
  >();
  for (const part of chunks(externalIds, 500)) {
    const rows = await tx
      .select({ row: transactions, format: importBatches.format })
      .from(transactions)
      .leftJoin(importBatches, eq(importBatches.id, transactions.importBatchId))
      .where(
        and(
          eq(transactions.accountId, account.id),
          eq(transactions.externalSource, 'pluggy'),
          inArray(transactions.externalId, part),
        ),
      )
      .for('update', { of: transactions });
    for (const r of rows) {
      existing.set(r.row.externalId as string, { row: r.row, fromPluggy: r.format === 'pluggy' });
    }
  }

  const unlinked: number[] = [];
  const pendingRelated: Array<{ id: string; index: number }> = [];
  for (const i of indexes) {
    const line = lineAt(i);
    const found = existing.get(line.externalId);
    if (!found) {
      unlinked.push(i);
      continue;
    }
    const { row, fromPluggy } = found;
    rowIdByIndex.set(i, row.id);
    if (row.deletedReason === 'user') {
      counts.skippedUserDeleted++;
      continue;
    }
    if (row.deletedAt !== null) {
      await tx
        .update(transactions)
        .set({
          ...(fromPluggy
            ? {
                ...lineColumns(line),
                kind: line.kind,
                invoiceId: await invoiceIdFor(line),
                importBatchId: await ensureBatch(),
              }
            : {}),
          transferId: null,
          deletedAt: null,
          deletedReason: null,
          version: sql`${transactions.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(eq(transactions.id, row.id));
      if (fromPluggy) pendingRelated.push({ id: row.id, index: i });
      counts.restored++;
      touched.push(row.id);
      changed = true;
      continue;
    }
    if (fromPluggy) {
      const invoiceId = card === null ? null : await invoiceIdFor(line);
      const differs =
        row.date !== line.date ||
        row.amountCents !== line.amountCents ||
        row.descriptionRaw !== line.descriptionRaw ||
        row.installmentNumber !== (line.installment?.index ?? null) ||
        row.installmentCount !== (line.installment?.count ?? null) ||
        (card !== null && row.invoiceId !== invoiceId);
      if (!differs) {
        counts.unchanged++;
        matched.push(row.id);
        continue;
      }
      // Mantém categoria, notas, pareamento e `kind` decidido pelo Yuri (como a importação).
      await tx
        .update(transactions)
        .set({
          ...lineColumns(line),
          invoiceId,
          importBatchId: await ensureBatch(),
          version: sql`${transactions.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(eq(transactions.id, row.id));
      pendingRelated.push({ id: row.id, index: i });
      counts.updated++;
      (row.descriptionRaw !== line.descriptionRaw ? touched : matched).push(row.id);
      changed = true;
      continue;
    }
    // Adotada de um arquivo: o arquivo manda; só o valor acompanha o Pluggy, com aviso. Diferença
    // dentro da tolerância da adoção (arredondamento do Pluggy) não conta como mudança.
    if (
      Math.abs(row.amountCents - line.amountCents) > deps.importDomain.adoptionAmountToleranceCents
    ) {
      await tx
        .update(transactions)
        .set({
          amountCents: line.amountCents,
          version: sql`${transactions.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(eq(transactions.id, row.id));
      warnings.push({
        code: 'ADOPTED_AMOUNT_CHANGED',
        message: `O valor de um lançamento de ${row.date} mudou no Pluggy; atualizado.`,
      });
      counts.updated++;
      touched.push(row.id);
      changed = true;
    } else {
      counts.unchanged++;
      matched.push(row.id);
    }
  }

  // 2. Id que mudou no Pluggy (pendente → confirmado): re-liga a linha cujo id sumiu.
  const vanished = await vanishedRows(tx, account, new Set(externalIds), window);
  const relinked = await adopt(tx, account, unlinked, lineAt, deps.importDomain, vanished);
  for (const [index, a] of relinked) {
    const line = lineAt(index);
    const row = vanished.find((r) => r.row.id === a.id) as (typeof vanished)[number];
    rowIdByIndex.set(index, a.id);
    const base = {
      externalId: line.externalId,
      version: sql`${transactions.version} + 1`,
      updatedAt: sql`now()`,
    };
    if (a.deletedByUser) {
      await tx.update(transactions).set(base).where(eq(transactions.id, a.id));
      counts.skippedUserDeleted++;
    } else if (row.fromPluggy) {
      await tx
        .update(transactions)
        .set({
          ...base,
          ...lineColumns(line),
          invoiceId: await invoiceIdFor(line),
          importBatchId: await ensureBatch(),
        })
        .where(eq(transactions.id, a.id));
      pendingRelated.push({ id: a.id, index });
      counts.updated++;
      (row.row.descriptionRaw !== line.descriptionRaw ? touched : matched).push(a.id);
    } else {
      // Adotada de um arquivo: o arquivo manda; só o valor acompanha (fora da tolerância).
      const amountChanged =
        Math.abs(row.row.amountCents - line.amountCents) >
        deps.importDomain.adoptionAmountToleranceCents;
      await tx
        .update(transactions)
        .set({ ...base, ...(amountChanged ? { amountCents: line.amountCents } : {}) })
        .where(eq(transactions.id, a.id));
      if (amountChanged) {
        warnings.push({
          code: 'ADOPTED_AMOUNT_CHANGED',
          message: `O valor de um lançamento de ${row.row.date} mudou no Pluggy; atualizado.`,
        });
      }
      counts.updated++;
      (amountChanged ? touched : matched).push(a.id);
    }
    await ensureBatch();
    changed = true;
  }
  const relinkedIds = new Set([...relinked.values()].map((a) => a.id));
  const gone = vanished.filter((r) => r.row.deletedAt === null && !relinkedIds.has(r.row.id));
  if (gone.length > 0) {
    warnings.push({
      code: 'PLUGGY_LINE_VANISHED',
      message: `${gone.length} lançamento(s) que vieram do Pluggy não aparecem mais lá (compra pendente cancelada?); confira e apague se for o caso.`,
    });
  }
  const unlinkedLeft = unlinked.filter((i) => !relinked.has(i));

  // 3. Adoção (vivas e apagadas pelo Yuri, numa passada só do domínio).
  const adopted = await adopt(tx, account, unlinkedLeft, lineAt, deps.importDomain);
  for (const [index, a] of adopted) {
    rowIdByIndex.set(index, a.id);
    await ensureBatch();
    await tx
      .update(transactions)
      .set({
        externalSource: 'pluggy',
        externalId: lineAt(index).externalId,
        version: sql`${transactions.version} + 1`,
        updatedAt: sql`now()`,
      })
      .where(eq(transactions.id, a.id));
    changed = true;
    if (a.deletedByUser) counts.skippedUserDeleted++;
    else {
      counts.adopted++;
      matched.push(a.id);
    }
  }
  const remaining = unlinkedLeft.filter((i) => !adopted.has(i));

  // 4. Inserção.
  const inserts = [];
  for (const i of remaining) {
    const line = lineAt(i);
    const id = newId();
    rowIdByIndex.set(i, id);
    pendingRelated.push({ id, index: i });
    inserts.push({
      id,
      accountId: account.id,
      invoiceId: await invoiceIdFor(line),
      importBatchId: await ensureBatch(),
      ...lineColumns(line),
      kind: line.kind,
      idempotencyKey: null,
      externalSource: 'pluggy' as const,
      externalId: line.externalId,
    });
  }
  for (let k = 0; k < inserts.length; k += INSERT_CHUNK) {
    await tx.insert(transactions).values(inserts.slice(k, k + INSERT_CHUNK));
  }
  counts.inserted = inserts.length;
  touched.push(...inserts.map((r) => r.id));
  if (inserts.length > 0) changed = true;

  // ADR 0017: linha nova numa fatura que já veio por arquivo e não casou com nenhuma linha dele →
  // aviso para o Claude conferir (sobras que a adoção não pega).
  const invoiceIds = [
    ...new Set(inserts.flatMap((r) => (r.invoiceId === null ? [] : [r.invoiceId]))),
  ];
  if (invoiceIds.length > 0) {
    const fromFile = await tx
      .selectDistinct({ invoiceId: transactions.invoiceId })
      .from(transactions)
      .where(
        and(
          inArray(transactions.invoiceId, invoiceIds),
          isNotNull(transactions.idempotencyKey),
          isNull(transactions.deletedAt),
        ),
      );
    const fileInvoices = new Set(fromFile.map((r) => r.invoiceId));
    for (const r of inserts) {
      if (r.invoiceId !== null && fileInvoices.has(r.invoiceId)) {
        warnings.push({
          code: 'POSSIBLE_DUPLICATE',
          message: `Lançamento de ${r.date} (${r.amountCents} centavos) entrou numa fatura já importada por arquivo sem casar com nenhuma linha dela: confira se é duplicado.`,
        });
      }
    }
  }

  // IOF/estorno → compra (depois de tudo gravado: a FK aponta para a mesma tabela).
  for (const { id, index } of pendingRelated) {
    const relatedIndex = lineAt(index).relatedIndex;
    const related = relatedIndex === null ? null : (rowIdByIndex.get(relatedIndex) ?? null);
    if (related !== null && related !== id) {
      await tx
        .update(transactions)
        .set({ relatedTransactionId: related })
        .where(eq(transactions.id, id));
    }
  }

  counts.warnings = warnings.length;
  return { counts, warnings, touched, matched, changed };
}

type TransactionRow = typeof transactions.$inferSelect;

/**
 * Linhas da conta já ligadas ao Pluggy (vivas ou apagadas pelo Yuri) cujo `external_id` não veio
 * nesta busca, com data dentro da janela (depois da margem): o Pluggy trocou o id ou o lançamento
 * sumiu (pendente cancelado).
 */
async function vanishedRows(
  tx: Db,
  account: AccountRow,
  fetchedIds: ReadonlySet<string>,
  window: { from: string; to: string },
): Promise<Array<{ row: TransactionRow; fromPluggy: boolean }>> {
  const from = shiftCivilDate(window.from, VANISHED_MARGIN_DAYS);
  if (from > window.to) return [];
  const rows = await tx
    .select({ row: transactions, format: importBatches.format })
    .from(transactions)
    .leftJoin(importBatches, eq(importBatches.id, transactions.importBatchId))
    .where(
      and(
        eq(transactions.accountId, account.id),
        eq(transactions.externalSource, 'pluggy'),
        or(isNull(transactions.deletedAt), eq(transactions.deletedReason, 'user')),
        sql`${transactions.date} between ${from} and ${window.to}`,
      ),
    )
    .for('update', { of: transactions });
  return rows
    .filter((r) => !fetchedIds.has(r.row.externalId as string))
    .map((r) => ({ row: r.row, fromPluggy: r.format === 'pluggy' }));
}

/**
 * Adoção (domínio) contra as linhas da conta sem `external_id`, vivas ou apagadas pelo Yuri (essas
 * ganham o vínculo e continuam apagadas), ou contra `pool` (linhas cujo id sumiu do Pluggy).
 * Devolve índice da linha → linha adotada.
 */
async function adopt(
  tx: Db,
  account: AccountRow,
  indexes: readonly number[],
  lineAt: (i: number) => SyncLine,
  importDomain: ImportDomain,
  pool?: ReadonlyArray<{ row: TransactionRow }>,
): Promise<Map<number, { id: string; deletedByUser: boolean; amountDeltaCents: number }>> {
  const out = new Map<number, { id: string; deletedByUser: boolean; amountDeltaCents: number }>();
  if (indexes.length === 0) return out;
  if (pool !== undefined && pool.length === 0) return out;
  const dates = indexes.map((i) => lineAt(i).date).sort();
  const from = shiftCivilDate(dates[0] as string, -importDomain.adoptionSearchDays);
  const to = shiftCivilDate(dates.at(-1) as string, importDomain.adoptionSearchDays);
  const candidates =
    pool !== undefined
      ? pool.map((p) => p.row)
      : await tx
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.accountId, account.id),
              isNull(transactions.externalId),
              or(isNull(transactions.deletedAt), eq(transactions.deletedReason, 'user')),
              sql`${transactions.date} between ${from} and ${to}`,
            ),
          )
          .for('update');
  if (candidates.length === 0) return out;
  const byId = new Map(candidates.map((r) => [r.id, r]));
  const pairs = importDomain.planAdoption(
    asStatementKind(account.kind),
    indexes.map((i) => {
      const l = lineAt(i);
      return {
        id: String(i),
        date: l.date,
        amountCents: l.amountCents,
        description: l.descriptionRaw,
        installment: l.installment,
      };
    }),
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
  for (const p of pairs) {
    out.set(Number(p.incomingId), {
      id: p.existingId,
      deletedByUser: byId.get(p.existingId)?.deletedAt != null,
      amountDeltaCents: p.amountDeltaCents,
    });
  }
  return out;
}

function lineColumns(line: SyncLine) {
  return {
    date: line.date,
    amountCents: line.amountCents,
    descriptionRaw: line.descriptionRaw,
    descriptionNorm: line.descriptionNorm,
    lineClass: line.lineClass,
    installmentNumber: line.installment?.index ?? null,
    installmentCount: line.installment?.count ?? null,
  };
}

function zeroCounts(): SyncCounts {
  return {
    inserted: 0,
    adopted: 0,
    updated: 0,
    restored: 0,
    unchanged: 0,
    skippedUserDeleted: 0,
    warnings: 0,
  };
}

function addCounts(into: SyncCounts, from: SyncCounts): void {
  into.inserted += from.inserted;
  into.adopted += from.adopted;
  into.updated += from.updated;
  into.restored += from.restored;
  into.unchanged += from.unchanged;
  into.skippedUserDeleted += from.skippedUserDeleted;
}

/** Contagens do lote no formato de `imports.list` (`removed` é sempre 0: a sync é aditiva). */
function toImportCounts(c: SyncCounts): ImportCounts {
  return {
    ...emptyCounts(),
    inserted: c.inserted,
    restored: c.restored,
    updated: c.updated,
    unchanged: c.unchanged,
    skippedUserDeleted: c.skippedUserDeleted,
    adopted: c.adopted,
  };
}

/** `AAAA-MM-DD hh:mm` em America/Sao_Paulo (nome do lote). */
export function localStamp(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: SAO_PAULO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
}

/** Erro → código estável do estado (`lastRun.errorCode`) e da resposta. */
export function syncErrorOf(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof PluggyError) {
    return new ApiError(502, err.code, err.message);
  }
  return new ApiError(
    500,
    SyncErrorCode.SYNC_FAILED,
    'A sincronização falhou ao gravar; nada foi gravado.',
  );
}
