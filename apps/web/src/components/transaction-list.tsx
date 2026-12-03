import { Link } from '@tanstack/react-router';
import type { Account, Invoice, Transaction } from '@yufin/contracts';
import { ArrowLeftRight } from 'lucide-react';
import { Fragment } from 'react';
import {
  formatDayHeading,
  formatDayMonth,
  formatMoney,
  formatSignedMoney,
  invoiceMonthLabel,
} from '../format.ts';
import { useCategorizeTransaction } from '../mutations.tsx';
import { accountShortName, invoicePaidBy } from '../queries.ts';
import { DebtMovementBadge, InstallmentBadge, TransferBadge } from './badges.tsx';
import { CategoryChip, isInterest, useCategoryPicker } from './category.tsx';

// Linhas de lançamento (docs/ux/telas/lancamentos.md e faturas.md). O texto principal é o apelido
// da entidade; a descrição original do extrato fica como detalhe. Os dois são dado não confiável,
// renderizados só como texto (JSX escapa; nada de HTML nem autolink).

export interface TransactionContext {
  accounts: Map<string, Account>;
  /** Faturas conhecidas por id ("fatura de outubro" e "Pagou a fatura de setembro"). */
  invoices: Map<string, Invoice>;
  /** Com `?fatura` ativo, o link "fatura de …" da linha 2 é redundante. */
  hideInvoiceLink?: boolean;
}

/** Monta o contexto a partir das listas da API. */
export function transactionContext(
  accounts: Account[],
  invoices: Invoice[],
  hideInvoiceLink = false,
): TransactionContext {
  return {
    accounts: new Map(accounts.map((a) => [a.id, a])),
    invoices: new Map(invoices.map((i) => [i.id, i])),
    hideInvoiceLink,
  };
}

/** Valor com as regras de §2.3: transferência e movimento de dívida sem sinal, em muted. */
export function Amount({ tx, className = '' }: { tx: Transaction; className?: string }) {
  if (tx.kind !== 'regular') {
    return (
      <span className={`whitespace-nowrap tabular-nums text-muted-foreground ${className}`}>
        {formatMoney(tx.amountCents)}
      </span>
    );
  }
  const tone = isInterest(tx.category)
    ? 'text-interest'
    : tx.amountCents > 0
      ? 'text-income'
      : 'text-foreground';
  return (
    <span className={`whitespace-nowrap tabular-nums ${tone} ${className}`}>
      {formatSignedMoney(tx.amountCents)}
    </span>
  );
}

/** Chip de categoria de um lançamento `regular`: abre o popover e troca de forma otimista. */
function TransactionCategory({ tx }: { tx: Transaction }) {
  const picker = useCategoryPicker();
  const categorize = useCategorizeTransaction();
  return (
    <CategoryChip
      category={tx.category}
      busy={categorize.isPending}
      onOpen={(anchor) =>
        picker.open({
          anchor,
          currentId: tx.category?.id ?? null,
          direction: tx.amountCents > 0 ? 'in' : 'out',
          remember: { merchantName: tx.merchant?.displayName ?? null },
          onPick: (category, remember) => {
            if ((category?.id ?? null) === (tx.category?.id ?? null)) return;
            categorize.mutate({ tx, category, remember, anchor });
          },
        })
      }
    />
  );
}

/**
 * Perna do cartão de um pagamento de fatura: diz qual fatura ele quitou (faturas.md), para não
 * contradizer "Nenhum pagamento importado ainda" na fatura em que o Nubank o lançou.
 */
function PaidInvoiceLabel({ invoice }: { invoice: Invoice }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-xs font-medium text-muted-foreground">
      <ArrowLeftRight size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
      <span>
        Pagou a{' '}
        <Link
          to="/faturas/$invoiceId"
          params={{ invoiceId: invoice.id }}
          className="rounded-sm underline underline-offset-2 hover:text-foreground"
        >
          fatura de {invoiceMonthLabel(invoice.dueDate)}
        </Link>
      </span>
    </span>
  );
}

/** Coluna "Categoria": chip para `regular`; transferência e movimento de dívida levam o tipo. */
export function KindLabel({ tx, ctx }: { tx: Transaction; ctx: TransactionContext }) {
  if (tx.kind === 'transfer') {
    const isInvoicePayment = tx.lineClass === 'invoice_payment';
    if (isInvoicePayment && ctx.accounts.get(tx.accountId)?.kind === 'credit_card') {
      const paid = invoicePaidBy(tx, [...ctx.invoices.values()]);
      if (paid) return <PaidInvoiceLabel invoice={paid} />;
    }
    // " · sem par" só quando o par era esperado (pagamento de fatura) e falta.
    return <TransferBadge unpaired={tx.transferId === null && isInvoicePayment} />;
  }
  if (tx.kind === 'debt_movement') return <DebtMovementBadge />;
  return <TransactionCategory tx={tx} />;
}

/** Apelido da entidade (ou a descrição, sem entidade). */
export function primaryText(tx: Transaction): string {
  return tx.merchant?.displayName ?? tx.description;
}

/** A descrição original só aparece como detalhe quando o apelido é outro texto. */
function originalDetail(tx: Transaction): string | null {
  if (!tx.merchant) return null;
  return tx.merchant.displayName.trim().toLowerCase() === tx.description.trim().toLowerCase()
    ? null
    : tx.description;
}

function Description({ tx }: { tx: Transaction }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="truncate text-md font-medium" title={tx.description}>
        {primaryText(tx)}
      </span>
      {tx.installment ? (
        <InstallmentBadge index={tx.installment.index} count={tx.installment.count} />
      ) : null}
    </div>
  );
}

function AccountLine({ tx, ctx }: { tx: Transaction; ctx: TransactionContext }) {
  const account = ctx.accounts.get(tx.accountId);
  const due = tx.invoiceId ? ctx.invoices.get(tx.invoiceId)?.dueDate : undefined;
  const detail = originalDetail(tx);
  return (
    <span className="flex min-w-0 text-xs text-muted-foreground">
      {detail ? (
        <>
          <span className="min-w-0 truncate" title={detail}>
            {detail}
          </span>
          {/* Fora do trecho que trunca: o separador nunca some com a descrição longa. */}
          <span aria-hidden="true" className="shrink-0 whitespace-pre">
            {' · '}
          </span>
        </>
      ) : null}
      <span className="shrink-0">
        {accountShortName(account)}
        {tx.invoiceId && due && !ctx.hideInvoiceLink ? (
          <>
            {' · '}
            <Link
              to="/faturas/$invoiceId"
              params={{ invoiceId: tx.invoiceId }}
              className="rounded-sm underline-offset-2 hover:text-foreground hover:underline"
            >
              fatura de {invoiceMonthLabel(due)}
            </Link>
          </>
        ) : null}
      </span>
    </span>
  );
}

/** Agrupa por data civil, preservando a ordem da API (data decrescente). */
function groupByDay(items: Transaction[]): { date: string; items: Transaction[] }[] {
  const groups: { date: string; items: Transaction[] }[] = [];
  for (const tx of items) {
    const last = groups.at(-1);
    if (last && last.date === tx.date) last.items.push(tx);
    else groups.push({ date: tx.date, items: [tx] });
  }
  return groups;
}

/**
 * Tabela do desktop (≥ 1024 px). `compact` = lista da fatura: colunas mais estreitas e sem a linha
 * da conta (é tudo do cartão).
 */
export function TransactionTable({
  items,
  ctx,
  compact = false,
  caption,
}: {
  items: Transaction[];
  ctx: TransactionContext;
  compact?: boolean;
  caption: string;
}) {
  const cell = compact ? 'px-4 py-2.5' : 'px-4 py-3';
  return (
    <table className="w-full table-fixed border-collapse">
      <caption className="sr-only">{caption}</caption>
      <colgroup>
        <col className={compact ? 'w-16' : 'w-[72px]'} />
        <col />
        <col className={compact ? 'w-[184px]' : 'w-[240px]'} />
        <col className={compact ? 'w-[112px]' : 'w-[140px]'} />
      </colgroup>
      <thead className="sticky top-0 z-[1] bg-card">
        <tr className="h-10 text-left text-xs font-medium text-muted-foreground">
          <th scope="col" className="th-cell px-4 font-medium">
            Data
          </th>
          <th scope="col" className="th-cell px-4 font-medium">
            Descrição
          </th>
          <th scope="col" className="th-cell px-4 font-medium">
            Categoria
          </th>
          <th scope="col" className="th-cell px-4 text-right font-medium">
            Valor
          </th>
        </tr>
      </thead>
      <tbody>
        {items.map((tx, i) => {
          const firstOfDay = i === 0 || items[i - 1]?.date !== tx.date;
          return (
            <tr
              key={tx.id}
              className={`border-b border-border last:border-b-0 ${compact ? 'h-12' : 'h-14'}`}
            >
              <td className={`${cell} align-top text-sm font-medium tabular-nums`}>
                <span className={compact ? '' : 'inline-block pt-px'}>
                  {firstOfDay ? (
                    formatDayMonth(tx.date)
                  ) : (
                    <span className="sr-only">{formatDayMonth(tx.date)}</span>
                  )}
                </span>
              </td>
              <td className={`${cell} align-top`}>
                <div className="flex min-w-0 flex-col">
                  <Description tx={tx} />
                  {compact ? null : <AccountLine tx={tx} ctx={ctx} />}
                </div>
              </td>
              <td className={`${compact ? 'px-3 py-0.5' : 'px-3 py-1'} align-top`}>
                {/* Bloco na largura da célula: rótulos longos quebram linha em vez de invadir Valor. */}
                <span
                  className={`flex min-w-0 items-center ${compact ? 'min-h-11' : 'min-h-12'} ${tx.kind === 'regular' ? '' : 'px-1'}`}
                >
                  <KindLabel tx={tx} ctx={ctx} />
                </span>
              </td>
              <td className={`${cell} text-right align-top text-md font-medium`}>
                <Amount tx={tx} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function MobileRow({
  tx,
  ctx,
  trailing,
}: {
  tx: Transaction;
  ctx: TransactionContext;
  trailing: string;
}) {
  return (
    <li className="flex min-h-[72px] flex-col justify-center gap-1 px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <div className="min-w-0 flex-1">
          <Description tx={tx} />
        </div>
        <Amount tx={tx} className="text-md font-medium" />
      </div>
      <div className="-my-1.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span className="flex min-w-0 shrink items-center">
          <KindLabel tx={tx} ctx={ctx} />
        </span>
        <span aria-hidden="true">·</span>
        <span className="shrink-0 truncate">
          {trailing || accountShortName(ctx.accounts.get(tx.accountId))}
        </span>
      </div>
    </li>
  );
}

/** Cards por dia no celular (cabeçalho do dia fora do card, fixo sob o header ao rolar). */
export function TransactionDayCards({
  items,
  ctx,
}: {
  items: Transaction[];
  ctx: TransactionContext;
}) {
  return (
    <div className="flex flex-col gap-2">
      {groupByDay(items).map((group) => (
        <Fragment key={group.date}>
          <h3 className="day-heading sticky z-[1] -mx-4 bg-background px-4 pt-2 pb-1 text-sm font-semibold text-muted-foreground md:-mx-6 md:px-6">
            {formatDayHeading(group.date)}
          </h3>
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {group.items.map((tx) => (
              <MobileRow key={tx.id} tx={tx} ctx={ctx} trailing="" />
            ))}
          </ul>
        </Fragment>
      ))}
    </div>
  );
}

/** Lista da fatura no celular: um card, linha 2 com o tipo e a data. */
export function TransactionCompactCards({
  items,
  ctx,
}: {
  items: Transaction[];
  ctx: TransactionContext;
}) {
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-card">
      {items.map((tx) => (
        <MobileRow key={tx.id} tx={tx} ctx={ctx} trailing={formatDayMonth(tx.date)} />
      ))}
    </ul>
  );
}
