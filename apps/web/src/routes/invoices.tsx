import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  getRouteApi,
  Link,
  Navigate,
  Outlet,
  useNavigate,
  useParams,
} from '@tanstack/react-router';
import type { Account, Invoice, InvoiceDetail } from '@yufin/contracts';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Layers,
  Percent,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useMemo, useRef } from 'react';
import { InvoiceStatusBadge } from '../components/badges.tsx';
import { NeutralButton } from '../components/button.tsx';
import { ClaudeRequest, NothingImported } from '../components/empty-state.tsx';
import { PageHeader } from '../components/page-header.tsx';
import {
  TransactionCompactCards,
  type TransactionContext,
  TransactionTable,
  transactionContext,
} from '../components/transaction-list.tsx';
import {
  CARD,
  CARD_PADDED,
  Pending,
  PlaceholderRows,
  SectionError,
  TEXT_LINK,
  useDesktop,
  useDocumentTitle,
} from '../components/ui.tsx';
import {
  formatCount,
  formatDayMonth,
  formatFullDate,
  formatInstant,
  formatMoney,
  invoiceMonthLabel,
  invoiceTitleMonth,
  MINUS,
  parseCivil,
  todayCivil,
} from '../format.ts';
import {
  accountsQuery,
  defaultInvoice,
  invoiceQuery,
  invoicesQuery,
  invoiceUiStatus,
  isEmptyLedger,
  isNotFound,
  primaryAccount,
  transactionsQuery,
} from '../queries.ts';

// Faturas (docs/ux/telas/faturas.md): lista à esquerda + detalhe à direita no desktop; no celular
// só o detalhe, com ‹ › entre faturas. Status sempre com palavra + ícone; "Vencida" é derivada aqui.

const detailRoute = getRouteApi('/_app/faturas/$invoiceId');

/** Tolerância de arredondamento entre pagamento e total (regra de negócio; o backend já aplica). */
const TOLERANCE_CENTS = 10;

/** Faturas do cartão em foco (o da fatura aberta, ou o principal), vencimento decrescente. */
function useCardInvoices() {
  const accounts = useQuery(accountsQuery);
  // Sem nada importado não há fatura a buscar.
  const hasData = accounts.data !== undefined && !isEmptyLedger(accounts.data.items);
  const invoices = useQuery({ ...invoicesQuery(), enabled: hasData });
  const params = useParams({ strict: false });
  const currentId = params.invoiceId;

  const cards = (accounts.data?.items ?? []).filter((a) => a.kind === 'credit_card');
  const all = invoices.data ?? [];
  const cardId =
    all.find((i) => i.id === currentId)?.accountId ??
    primaryAccount(accounts.data?.items ?? [], 'credit_card')?.id;
  const cardInvoices = all
    .filter((i) => i.accountId === cardId)
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate));

  return { accounts, invoices, cards, cardId, cardInvoices, currentId };
}

// ---------------------------------------------------------------------------------------------
// Layout (`/faturas` e `/faturas/$invoiceId`)

export function InvoicesLayout() {
  const { accounts, invoices, cards, cardId, cardInvoices } = useCardInvoices();
  const desktop = useDesktop();

  const loading = (
    <div className="grid items-start gap-5 lg:grid-cols-[300px_1fr]">
      {desktop ? (
        <div aria-busy="true" className={CARD}>
          <PlaceholderRows count={4} rowClass="h-14" />
        </div>
      ) : null}
      <DetailLoading />
    </div>
  );

  let body: ReactNode;
  if (accounts.isError) {
    body = (
      <SectionError
        error={accounts.error}
        onRetry={() => void accounts.refetch()}
        busy={accounts.isFetching}
      />
    );
  } else if (accounts.isPending) {
    body = loading;
  } else if (isEmptyLedger(accounts.data.items)) {
    body = <NothingImported />;
  } else if (invoices.isError) {
    body = (
      <SectionError
        error={invoices.error}
        onRetry={() => void invoices.refetch()}
        busy={invoices.isFetching}
      />
    );
  } else if (invoices.isPending) {
    body = loading;
  } else if (cardInvoices.length === 0) {
    body = <NoInvoices />;
  } else {
    body = (
      <>
        {cards.length > 1 && cardId ? <CardSelect cards={cards} cardId={cardId} /> : null}
        {desktop ? (
          <div className="grid grid-cols-[300px_minmax(0,1fr)] items-start gap-5">
            <InvoiceList invoices={cardInvoices} />
            <Outlet />
          </div>
        ) : (
          <Outlet />
        )}
      </>
    );
  }

  return (
    <>
      <PageHeader title="Faturas" />
      {body}
    </>
  );
}

function NoInvoices() {
  return (
    <section
      aria-labelledby="sem-faturas"
      className={`${CARD_PADDED} flex max-w-[560px] flex-col gap-4`}
    >
      <h2 id="sem-faturas" className="text-xl font-semibold">
        Nenhuma fatura importada
      </h2>
      <p className="text-base">
        Mande o CSV da fatura do cartão (Nubank_AAAA-MM-DD.csv) para o Claude Code.
      </p>
      <ClaudeRequest text="atualiza o YuFin com esta fatura" />
    </section>
  );
}

/** Mais de um cartão: `<select>` nativo que abre a fatura padrão do cartão escolhido. */
function CardSelect({ cards, cardId }: { cards: Account[]; cardId: string }) {
  const id = useId();
  const navigate = useNavigate();
  const invoices = useQuery(invoicesQuery());
  function onChange(next: string) {
    const target = defaultInvoice((invoices.data ?? []).filter((i) => i.accountId === next));
    if (target) void navigate({ to: '/faturas/$invoiceId', params: { invoiceId: target.id } });
  }
  return (
    <div className="flex max-w-[300px] flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        Cartão
      </label>
      <div className="relative">
        <select
          id={id}
          value={cardId}
          onChange={(e) => onChange(e.target.value)}
          className="select-native h-11 w-full rounded-md border border-input bg-card pr-10 pl-3.5 text-base text-foreground"
        >
          {cards.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <ChevronDown
          size={16}
          strokeWidth={1.75}
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-muted-foreground"
        />
      </div>
    </div>
  );
}

/** Lista do desktop: vencimento decrescente, cabeçalho de ano quando cruza anos. */
function InvoiceList({ invoices }: { invoices: Invoice[] }) {
  const listRef = useRef<HTMLElement>(null);
  const scrolled = useRef(false);
  const years = [...new Set(invoices.map((i) => parseCivil(i.dueDate).year))];
  const showYears = years.length > 1;

  // Só na primeira carga: o item aberto entra em vista; depois a rolagem é do Yuri.
  useEffect(() => {
    if (scrolled.current) return;
    const current = listRef.current?.querySelector('[aria-current="page"]');
    if (current) {
      current.scrollIntoView({ block: 'nearest' });
      scrolled.current = true;
    }
  });

  return (
    <nav
      ref={listRef}
      aria-label="Faturas do cartão"
      className={`${CARD} sticky top-7 max-h-[calc(100dvh-56px)] overflow-y-auto p-2`}
    >
      {years.map((year) => (
        <div key={year} className="flex flex-col gap-1">
          {showYears ? (
            <h2 className="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">{year}</h2>
          ) : null}
          <ul className="flex flex-col gap-1">
            {invoices
              .filter((i) => parseCivil(i.dueDate).year === year)
              .map((invoice) => (
                <li key={invoice.id}>
                  <Link
                    to="/faturas/$invoiceId"
                    params={{ invoiceId: invoice.id }}
                    resetScroll={false}
                    className="invoice-item group flex min-h-16 flex-col justify-center gap-1 rounded-md p-3 hover:bg-muted aria-[current=page]:bg-muted"
                  >
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-md font-medium group-aria-[current=page]:font-semibold">
                        {invoiceTitleMonth(invoice.dueDate)}
                      </span>
                      <span className="text-md font-semibold tabular-nums">
                        {formatMoney(invoice.totalCents)}
                      </span>
                    </span>
                    <span className="flex items-center justify-between gap-2">
                      <InvoiceStatusBadge status={invoiceUiStatus(invoice)} />
                      <span className="text-xs text-muted-foreground tabular-nums">
                        vence {formatDayMonth(invoice.dueDate)}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

// ---------------------------------------------------------------------------------------------
// `/faturas`: escolhe a fatura padrão e redireciona (replace)

export function InvoicesIndex() {
  // O layout só renderiza o Outlet com a lista carregada e não vazia.
  const { cardInvoices } = useCardInvoices();
  const target = defaultInvoice(cardInvoices);
  if (!target) return null;
  return <Navigate to="/faturas/$invoiceId" params={{ invoiceId: target.id }} replace />;
}

// ---------------------------------------------------------------------------------------------
// Detalhe

function DetailLoading() {
  return (
    <section
      aria-busy="true"
      aria-label="Fatura"
      className={`${CARD} flex flex-col gap-2 p-5 lg:p-6`}
    >
      <p className="text-sm text-muted-foreground">Fatura</p>
      <Pending className="text-3xl font-semibold" />
      <PlaceholderRows count={4} rowClass="h-8" />
    </section>
  );
}

type Direction = 'previous' | 'next';

function NeighborLink({
  id,
  direction,
  invoices,
  onNavigate,
}: {
  id: string | null;
  direction: Direction;
  invoices: Invoice[];
  onNavigate: (direction: Direction) => void;
}) {
  const neighbor = id ? invoices.find((i) => i.id === id) : undefined;
  const base = direction === 'previous' ? 'Fatura anterior' : 'Próxima fatura';
  const label = neighbor ? `${base}: ${invoiceMonthLabel(neighbor.dueDate)}` : base;
  const Icon = direction === 'previous' ? ChevronLeft : ChevronRight;
  const className =
    'inline-flex size-11 shrink-0 items-center justify-center rounded-md text-foreground hover:bg-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-55 aria-disabled:hover:bg-transparent';
  if (!id) {
    return (
      // Sem vizinha: botão focável e anunciado, mas inerte (design-system §5.1, "Indisponível").
      <button type="button" aria-disabled="true" aria-label={label} className={className}>
        <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
      </button>
    );
  }
  return (
    <Link
      to="/faturas/$invoiceId"
      params={{ invoiceId: id }}
      resetScroll={false}
      aria-label={label}
      data-neighbor={direction}
      onClick={() => onNavigate(direction)}
      className={className}
    >
      <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
    </Link>
  );
}

/** Linha de pagamento (faturas.md, "Pago × total"). */
function PaymentLine({ invoice }: { invoice: InvoiceDetail }) {
  const status = invoiceUiStatus(invoice);
  const rest = invoice.totalCents - invoice.paidCents;
  const total = formatMoney(invoice.totalCents);
  const paid = formatMoney(invoice.paidCents);
  const note = (text: string) => <p className="text-xs text-muted-foreground">{text}</p>;

  if (status === 'paid') {
    if (rest === 0) return <p className="text-sm tabular-nums">Paga: {paid}.</p>;
    // Acima da tolerância, para mais: excedente de verdade (vira crédito). Dentro dela, para mais
    // ou para menos, é arredondamento (nas faturas reais, 5–7 centavos a mais).
    if (rest < -TOLERANCE_CENTS) {
      return (
        <div className="flex flex-col gap-0.5 tabular-nums">
          <p className="text-sm">
            Paga: {paid}, {formatMoney(rest)} a mais.
          </p>
          {note('O excedente vira crédito na próxima fatura.')}
        </div>
      );
    }
    return (
      <div className="flex flex-col gap-0.5 tabular-nums">
        <p className="text-sm">
          Paga: {paid} de {total}.
        </p>
        {Math.abs(rest) <= TOLERANCE_CENTS
          ? note(`Diferença de ${formatMoney(rest)}, dentro da tolerância de arredondamento.`)
          : null}
      </div>
    );
  }

  if (status === 'closed' || status === 'overdue') {
    if (invoice.paidCents <= 0) {
      return (
        <p className="text-sm tabular-nums">
          {status === 'overdue' ? `Venceu em ${formatDayMonth(invoice.dueDate)}. ` : ''}
          Nenhum pagamento importado ainda.
        </p>
      );
    }
    const pct =
      invoice.totalCents > 0
        ? Math.min(100, Math.max(0, (invoice.paidCents / invoice.totalCents) * 100))
        : 0;
    return (
      <div className="flex flex-col gap-2 tabular-nums">
        <p className="text-sm">
          Pago {paid} de {total} · faltam{' '}
          <strong className="font-semibold">{formatMoney(rest)}</strong>.
        </p>
        <svg
          role="img"
          aria-label={`${Math.floor(pct)}% pago`}
          className="h-2 w-full max-w-[400px]"
          preserveAspectRatio="none"
        >
          <rect width="100%" height="8" rx="4" className="fill-muted" />
          <rect width={`${pct}%`} height="8" rx="4" className="fill-primary" />
        </svg>
      </div>
    );
  }

  if (status === 'open') {
    return (
      <p className="text-sm tabular-nums">
        Fecha em {formatDayMonth(invoice.periodEnd)}. O total ainda pode mudar.
      </p>
    );
  }

  return (
    <p className="text-sm tabular-nums">
      Parcelas já lançadas. Novas compras entram de {formatDayMonth(invoice.periodStart)} a{' '}
      {formatDayMonth(invoice.periodEnd)}.
    </p>
  );
}

function CompositionRow({
  label,
  shortLabel,
  icon,
  value,
  valueClass = 'text-foreground',
  note,
}: {
  label: string;
  shortLabel?: string;
  icon?: ReactNode;
  value: string;
  valueClass?: string;
  note?: string;
}) {
  return (
    <div className="flex min-h-9 items-start justify-between gap-4 py-1.5">
      <dt className="flex min-w-0 flex-col">
        <span className="flex items-center gap-1.5 text-sm">
          {icon}
          {shortLabel ? (
            <>
              <span className="lg:hidden" aria-hidden="true">
                {shortLabel}
              </span>
              <span className="sr-only lg:not-sr-only">{label}</span>
            </>
          ) : (
            label
          )}
        </span>
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      </dt>
      <dd className={`text-sm font-medium whitespace-nowrap tabular-nums ${valueClass}`}>
        {value}
      </dd>
    </div>
  );
}

/** Composição (`<dl>`): linhas só quando ≠ 0, exceto "Compras e parcelas". */
function Composition({ invoice }: { invoice: InvoiceDetail }) {
  const c = invoice.composition;
  const sum =
    c.purchasesCents + c.pixCreditCents + c.debtMovementCents + c.feesCents + c.refundsCents;
  useEffect(() => {
    if (sum !== invoice.totalCents) {
      // Bug de backend (o contrato garante Σ = total); a UI mostra mesmo assim.
      console.warn(`Composição da fatura ${invoice.id} soma ${sum}, total ${invoice.totalCents}.`);
    }
  }, [sum, invoice.id, invoice.totalCents]);

  const iconClass = 'shrink-0';
  return (
    <section aria-labelledby="composicao" className="flex flex-col gap-1">
      <h3 id="composicao" className="text-md font-semibold">
        Composição
      </h3>
      <dl className="flex flex-col">
        <CompositionRow label="Compras e parcelas" value={formatMoney(c.purchasesCents)} />
        {c.pixCreditCents !== 0 ? (
          <CompositionRow
            label="Pix no crédito"
            icon={
              <ArrowLeftRight
                size={16}
                strokeWidth={1.75}
                aria-hidden="true"
                className={iconClass}
              />
            }
            value={formatMoney(c.pixCreditCents)}
            note="Vai para a conta; o gasto é o Pix enviado."
          />
        ) : null}
        {c.feesCents !== 0 ? (
          <CompositionRow
            label="Encargos (juros, IOF, multa)"
            shortLabel="Encargos"
            icon={
              <Percent
                size={16}
                strokeWidth={1.75}
                aria-hidden="true"
                className={`${iconClass} text-interest`}
              />
            }
            value={formatMoney(c.feesCents)}
            valueClass="text-interest"
          />
        ) : null}
        {c.debtMovementCents !== 0 ? (
          <CompositionRow
            label="Movimento de dívida"
            icon={<Layers size={16} strokeWidth={1.75} aria-hidden="true" className={iconClass} />}
            value={`${c.debtMovementCents < 0 ? MINUS : ''}${formatMoney(c.debtMovementCents)}`}
            valueClass="text-muted-foreground"
            note="Parcelamento ou saldo de fatura anterior; não é gasto."
          />
        ) : null}
        {c.refundsCents !== 0 ? (
          <CompositionRow
            label="Estornos e créditos"
            value={`${MINUS}${formatMoney(c.refundsCents)}`}
          />
        ) : null}
        <div className="mt-1 flex min-h-9 items-center justify-between gap-4 border-t border-border pt-2">
          <dt className="text-sm font-semibold">Total</dt>
          <dd className="text-sm font-semibold whitespace-nowrap tabular-nums">
            {formatMoney(invoice.totalCents)}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function InvoiceTransactions({ invoice, desktop }: { invoice: InvoiceDetail; desktop: boolean }) {
  const accounts = useQuery(accountsQuery);
  const invoices = useQuery(invoicesQuery());
  const tx = useInfiniteQuery(transactionsQuery({ invoiceId: invoice.id }));
  const items = useMemo(() => tx.data?.pages.flatMap((p) => p.items) ?? [], [tx.data]);
  const ctx: TransactionContext = useMemo(
    () => transactionContext(accounts.data?.items ?? [], invoices.data ?? [], true),
    [accounts.data, invoices.data],
  );

  let body: ReactNode;
  if (tx.isPending) {
    body = (
      <div aria-busy="true" className={CARD}>
        <PlaceholderRows count={4} rowClass="h-8" />
      </div>
    );
  } else if (tx.isError && !tx.data) {
    body = <SectionError error={tx.error} onRetry={() => void tx.refetch()} busy={tx.isFetching} />;
  } else if (items.length === 0) {
    body = <p className="text-sm text-muted-foreground">Nenhum lançamento nesta fatura ainda.</p>;
  } else {
    body = (
      <>
        {desktop ? (
          <div className={`${CARD} overflow-clip`}>
            <TransactionTable
              items={items}
              ctx={ctx}
              compact
              caption={`Lançamentos da fatura de ${invoiceMonthLabel(invoice.dueDate)}`}
            />
          </div>
        ) : (
          <TransactionCompactCards items={items} ctx={ctx} />
        )}
        {tx.hasNextPage ? (
          <div className="flex justify-center">
            <NeutralButton
              onClick={() => {
                if (!tx.isFetchingNextPage) void tx.fetchNextPage();
              }}
              busy={tx.isFetchingNextPage}
            >
              {tx.isFetchingNextPage ? 'Carregando…' : 'Mostrar mais'}
            </NeutralButton>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <section aria-labelledby="lancamentos-fatura" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h3 id="lancamentos-fatura" className="text-md font-semibold">
          Lançamentos{' '}
          <span className="tabular-nums">({formatCount(invoice.transactionCount)})</span>
        </h3>
        <Link to="/lancamentos" search={{ fatura: invoice.id }} className={TEXT_LINK}>
          Ver em Lançamentos →
        </Link>
      </div>
      {body}
    </section>
  );
}

export function InvoiceDetailPage() {
  const { invoiceId } = detailRoute.useParams();
  const desktop = useDesktop();
  const detail = useQuery(invoiceQuery(invoiceId));
  const { cardInvoices } = useCardInvoices();
  const title = detail.data ? `Fatura de ${invoiceMonthLabel(detail.data.dueDate)}` : 'Faturas';
  useDocumentTitle(title);

  // ‹ ›: o foco fica no botão usado. Se ele ficou indisponível (chegou à ponta), vai para o outro
  // vizinho ou para o h2 (faturas.md), em vez de cair no <body>.
  const cardRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const lastMove = useRef<Direction | null>(null);
  const shownId = detail.isPlaceholderData ? undefined : detail.data?.id;
  useEffect(() => {
    const direction = lastMove.current;
    const card = cardRef.current;
    if (!direction || !shownId || !card) return;
    lastMove.current = null;
    const active = document.activeElement;
    if (active instanceof HTMLAnchorElement && card.contains(active)) return;
    const other: Direction = direction === 'previous' ? 'next' : 'previous';
    const target =
      card.querySelector<HTMLElement>(`a[data-neighbor="${direction}"]`) ??
      card.querySelector<HTMLElement>(`a[data-neighbor="${other}"]`) ??
      headingRef.current;
    target?.focus();
  }, [shownId]);
  const onNavigate = (direction: Direction) => {
    lastMove.current = direction;
  };

  if (detail.isPending) return <DetailLoading />;
  if (detail.isError) {
    if (isNotFound(detail.error)) {
      return (
        <section className={`${CARD} flex flex-col items-start gap-1 p-5 lg:p-6`}>
          <p className="text-md">Essa fatura não existe mais.</p>
          <Link to="/faturas" className={TEXT_LINK}>
            Ver faturas
          </Link>
        </section>
      );
    }
    return (
      <section className={`${CARD} p-5 lg:p-6`}>
        <SectionError
          error={detail.error}
          onRetry={() => void detail.refetch()}
          busy={detail.isFetching}
        />
      </section>
    );
  }

  const invoice = detail.data;
  const status = invoiceUiStatus(invoice);
  const dueYear = parseCivil(invoice.dueDate).year;
  const showYear = dueYear !== parseCivil(todayCivil()).year;
  const heading = (
    <h2
      ref={headingRef}
      tabIndex={-1}
      className="min-w-0 text-center text-lg font-semibold lg:text-left lg:text-xl"
    >
      {title}
    </h2>
  );

  const card = (
    <section
      ref={cardRef}
      aria-label={title}
      aria-busy={detail.isPlaceholderData || undefined}
      className={`${CARD} flex flex-col gap-5 p-4 md:p-5 lg:p-6`}
    >
      <header className="flex flex-col gap-1">
        {desktop ? (
          <div className="flex items-center gap-1">
            <NeighborLink
              id={invoice.previousId}
              direction="previous"
              invoices={cardInvoices}
              onNavigate={onNavigate}
            />
            {heading}
            <NeighborLink
              id={invoice.nextId}
              direction="next"
              invoices={cardInvoices}
              onNavigate={onNavigate}
            />
            <span className="ml-auto">
              <InvoiceStatusBadge status={status} />
            </span>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-1">
              <NeighborLink
                id={invoice.previousId}
                direction="previous"
                invoices={cardInvoices}
                onNavigate={onNavigate}
              />
              {heading}
              <NeighborLink
                id={invoice.nextId}
                direction="next"
                invoices={cardInvoices}
                onNavigate={onNavigate}
              />
            </div>
            <div className="flex justify-center">
              <InvoiceStatusBadge status={status} />
            </div>
          </>
        )}
        <p className="text-sm text-muted-foreground tabular-nums lg:pl-1">
          Compras de{' '}
          {showYear ? formatFullDate(invoice.periodStart) : formatDayMonth(invoice.periodStart)} a{' '}
          {showYear ? formatFullDate(invoice.periodEnd) : formatDayMonth(invoice.periodEnd)}
          <span className="hidden lg:inline"> · </span>
          <br className="lg:hidden" />
          vence {formatFullDate(invoice.dueDate)}
        </p>
      </header>

      <div className="flex flex-col gap-1">
        <p className="text-3xl font-semibold tracking-tight tabular-nums">
          <span className="sr-only">Total: </span>
          {formatMoney(invoice.totalCents)}
        </p>
        <PaymentLine invoice={invoice} />
      </div>

      <Composition invoice={invoice} />

      {desktop ? <InvoiceTransactions invoice={invoice} desktop /> : null}

      {invoice.lastImportedAt ? (
        <p className="text-xs text-muted-foreground tabular-nums">
          Importada em {formatInstant(invoice.lastImportedAt)}
        </p>
      ) : null}
    </section>
  );

  if (desktop) return card;
  return (
    <div className="flex flex-col gap-6">
      {card}
      <InvoiceTransactions invoice={invoice} desktop={false} />
    </div>
  );
}
