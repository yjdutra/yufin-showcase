import { useQuery } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import type {
  Account,
  BudgetStatus,
  Invoice,
  MonthlyReport,
  OverviewMonth,
  PixCreditCost,
} from '@yufin/contracts';
import { ArrowDown, ArrowUp, ChevronRight, CircleAlert, Percent, Tag } from 'lucide-react';
import { lazy, type ReactNode, Suspense } from 'react';
import { InvoiceStatusBadge } from '../components/badges.tsx';
import {
  BudgetRow,
  HatchSwatch,
  hasCategoryBudget,
  hasCommitted,
  type MonthState,
  monthStateOf,
  PaceMark,
  paceOf,
  UncappedMark,
  type UncappedRow,
  uncappedRows,
} from '../components/budget.tsx';
import { CategoryDot, CategoryIcon } from '../components/category.tsx';
import { CopyButton } from '../components/copy-button.tsx';
import { NothingImported } from '../components/empty-state.tsx';
import { MonthPicker } from '../components/month-picker.tsx';
import { MonthsChartLegend } from '../components/months-chart-legend.tsx';
import { PageHeader } from '../components/page-header.tsx';
import { SyncAlert, SyncUpdatedLine, useSyncStatus } from '../components/sync.tsx';
import {
  CARD,
  CARD_PADDED,
  CardTitle,
  Pending,
  Placeholder,
  SectionError,
  TEXT_LINK,
  useDesktop,
  useDocumentTitle,
} from '../components/ui.tsx';
import {
  addMonths,
  civilDateOfInstant,
  daysBetween,
  defaultMonth,
  formatBps,
  formatCount,
  formatDayMonth,
  formatMoney,
  formatMoneyNegativeOnly,
  formatMonthInline,
  formatMonthLong,
  formatShare,
  formatSignedMoney,
  formatUpdatedAt,
  invoiceTitleMonth,
  monthNameOf,
  monthOf,
  monthRange,
  plural,
  todayCivil,
} from '../format.ts';
import {
  accountsQuery,
  budgetsStatusQuery,
  invoicesQuery,
  invoiceUiStatus,
  isEmptyLedger,
  latestImportQuery,
  monthlyReportQuery,
  overviewReportQuery,
  pixCreditCostQuery,
  primaryAccount,
  totalTransactions,
  upcomingInvoices,
} from '../queries.ts';

// Visão geral, Marco B (docs/ux/telas/visao-geral.md): "como está o meu mês?". Gastos do mês em
// destaque, receitas, saldo e conta; aviso "sem categoria"; gasto por categoria; próximas faturas;
// últimos 6 meses; custo do Pix no crédito; maiores entidades. Todo número vem pronto da API
// (`reports.*`); a tela só arruma e formata. Vazio → instrução para o Claude Code.

/** Atualização com mais de 35 dias vira lembrete (não alarme). */
const STALE_AFTER_DAYS = 35;

/**
 * Linha de apoio do cabeçalho. Sincronização automática ligada → "Atualizado automaticamente…" +
 * "Atualizar agora"; desligada (ou situação indisponível) → última importação de arquivo.
 */
function UpdatedLine({ accounts }: { accounts: Account[] }) {
  const sync = useSyncStatus();
  const count = totalTransactions(accounts);
  const noun = count === 1 ? 'lançamento' : 'lançamentos';
  const countText = `${formatCount(count)} ${noun}`;

  // Sem saber ainda se a sincronização está ligada, só a contagem (sem piscar de uma linha à outra).
  if (sync.isPending) {
    return <p className="text-sm text-muted-foreground tabular-nums">{countText}</p>;
  }
  if (sync.data?.enabled) return <SyncUpdatedLine status={sync.data} countText={countText} />;
  return <ImportUpdatedLine countText={countText} />;
}

/** "Atualizado hoje, 14:32 · 412 lançamentos" pela última importação de arquivo. */
function ImportUpdatedLine({ countText }: { countText: string }) {
  const latest = useQuery(latestImportQuery);

  if (latest.isPending || latest.isError || !latest.data) {
    // Sem a data da importação, a contagem ainda vale.
    return <p className="text-sm text-muted-foreground tabular-nums">{countText}</p>;
  }

  const createdAt = latest.data.createdAt;
  const age = daysBetween(civilDateOfInstant(createdAt), todayCivil());
  if (age > STALE_AFTER_DAYS) {
    return (
      <p className="flex items-start gap-1.5 text-sm text-warning">
        <CircleAlert size={16} strokeWidth={1.75} aria-hidden="true" className="mt-0.5 shrink-0" />
        <span>Atualizado há {age} dias. Mande os extratos novos para o Claude Code.</span>
      </p>
    );
  }
  return (
    <p className="text-sm text-muted-foreground tabular-nums">
      Atualizado {formatUpdatedAt(createdAt)} · {countText}
    </p>
  );
}

function invoiceSecondLine(invoice: Invoice): string {
  const status = invoiceUiStatus(invoice);
  if (status === 'overdue') return `venceu em ${formatDayMonth(invoice.dueDate)}`;
  if (status === 'closed') {
    const rest = invoice.totalCents - invoice.paidCents;
    const partial = invoice.paidCents > 0 && rest > 0 ? ` · faltam ${formatMoney(rest)}` : '';
    return `vence ${formatDayMonth(invoice.dueDate)}${partial}`;
  }
  if (status === 'open') {
    return `fecha ${formatDayMonth(invoice.periodEnd)} · vence ${formatDayMonth(invoice.dueDate)}`;
  }
  if (status === 'future') return 'parcelas já lançadas';
  return `vence ${formatDayMonth(invoice.dueDate)}`;
}

/** Uma fatura da lista "Próximas faturas" (link para o detalhe). */
function UpcomingInvoiceRow({ invoice }: { invoice: Invoice }) {
  return (
    <li>
      <Link
        to="/faturas/$invoiceId"
        params={{ invoiceId: invoice.id }}
        className="-mx-2 flex min-h-14 flex-col justify-center gap-0.5 rounded-md px-2 py-2 hover:bg-muted"
      >
        <span className="flex items-center gap-2">
          <span className="text-md font-medium">{invoiceTitleMonth(invoice.dueDate)}</span>
          <InvoiceStatusBadge status={invoiceUiStatus(invoice)} />
          <span className="ml-auto text-md font-semibold tabular-nums">
            {formatMoney(invoice.totalCents)}
          </span>
        </span>
        <span className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
          {invoiceSecondLine(invoice)}
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" className="ml-auto" />
        </span>
      </Link>
    </li>
  );
}

function UpcomingInvoices({ accounts }: { accounts: Account[] }) {
  const card = primaryAccount(accounts, 'credit_card');
  const invoices = useQuery({ ...invoicesQuery(card?.id), enabled: card !== undefined });
  const titleId = 'proximas-faturas';

  let body: ReactNode;
  if (!card) {
    body = (
      <p className="text-sm text-muted-foreground">
        Nenhuma fatura importada. Mande o CSV da fatura do cartão para o Claude Code.
      </p>
    );
  } else if (invoices.isPending) {
    body = <Placeholder className="h-[168px]" />;
  } else if (invoices.isError) {
    body = (
      <SectionError
        error={invoices.error}
        onRetry={() => void invoices.refetch()}
        busy={invoices.isFetching}
      />
    );
  } else {
    const upcoming = upcomingInvoices(invoices.data);
    if (upcoming.length === 0) {
      const lastPaid = invoices.data.find((i) => i.status === 'paid');
      body = (
        <div className="flex flex-col gap-1 text-sm">
          <p>Nenhuma fatura a pagar.</p>
          {lastPaid ? (
            <p className="text-muted-foreground tabular-nums">
              {invoiceTitleMonth(lastPaid.dueDate)} paga · venceu em{' '}
              {formatDayMonth(lastPaid.dueDate)}
            </p>
          ) : null}
        </div>
      );
    } else {
      body = (
        <ul className="flex flex-col divide-y divide-border">
          {upcoming.map((invoice) => (
            <UpcomingInvoiceRow key={invoice.id} invoice={invoice} />
          ))}
        </ul>
      );
    }
  }

  return (
    <section
      aria-labelledby={titleId}
      aria-busy={invoices.isFetching && invoices.isPending ? true : undefined}
      className={`${CARD_PADDED} flex flex-col gap-3 lg:col-span-5`}
    >
      <CardTitle id={titleId}>Próximas faturas</CardTitle>
      {body}
      {card ? (
        <Link to="/faturas" className={`${TEXT_LINK} self-start`}>
          Todas as faturas →
        </Link>
      ) : null}
    </section>
  );
}

const route = getRouteApi('/_app/');

/** Recharts só quando o card aparece (fora do bundle inicial). */
const MonthsChart = lazy(() => import('../components/months-chart.tsx'));

/** Pedido que o Yuri cola no Claude Code para categorizar o que falta. */
export const ORGANIZE_REQUEST = 'Organize meus gastos no YuFin';

/** Diferença abaixo de R$ 1,00 conta como "igual". */
const SAME_THRESHOLD_CENTS = 100;

// ---------------------------------------------------------------------------------------------
// KPIs (design-system §5.7)

function Comparison({ current, previous }: { current: number; previous: OverviewMonth }) {
  const prevName = monthNameOf(previous.month);
  const diff = current - previous.expensesCents;
  if (Math.abs(diff) < SAME_THRESHOLD_CENTS) {
    return <span>igual a {prevName}</span>;
  }
  const Icon = diff < 0 ? ArrowDown : ArrowUp;
  return (
    <span className="inline-flex items-start gap-1">
      <Icon size={14} strokeWidth={2} aria-hidden="true" className="mt-[3px] shrink-0" />
      <span>
        <span className="tabular-nums">{formatMoney(diff)}</span> {diff < 0 ? 'a menos' : 'a mais'}{' '}
        que em {prevName}
      </span>
    </span>
  );
}

function SpendingKpi({
  report,
  previous,
}: {
  report: MonthlyReport | undefined;
  previous: OverviewMonth | undefined;
}) {
  // Mês corrente: comparar parte do mês com o mês anterior inteiro engana (visao-geral.md).
  const today = todayCivil();
  const inProgress =
    report && report.month === monthOf(today)
      ? { day: Number(today.slice(8)), days: Number(monthRange(report.month).to.slice(8)) }
      : null;
  return (
    <div className={`${CARD_PADDED} flex flex-col gap-1`}>
      <dl className="flex flex-col gap-1.5">
        <dt className="text-sm font-medium text-muted-foreground">Gastos do mês</dt>
        <dd className="flex flex-col gap-1.5">
          {report ? (
            <span className="kpi-hero text-3xl font-semibold tracking-tight tabular-nums">
              {formatMoney(report.expensesCents)}
            </span>
          ) : (
            <Pending className="text-3xl font-semibold" />
          )}
          {report && inProgress ? (
            <span className="text-sm text-muted-foreground tabular-nums">
              Mês em andamento · dia {inProgress.day} de {inProgress.days}
            </span>
          ) : report && previous && previous.transactionCount > 0 ? (
            <span className="text-sm text-muted-foreground">
              <Comparison current={report.expensesCents} previous={previous} />
            </span>
          ) : null}
          {report && report.feesCents > 0 ? (
            <span className="inline-flex items-start gap-1 text-sm text-interest">
              <Percent size={14} strokeWidth={2} aria-hidden="true" className="mt-[3px] shrink-0" />
              <span>
                <span className="tabular-nums">{formatMoney(report.feesCents)}</span> de juros e
                encargos
              </span>
            </span>
          ) : null}
        </dd>
      </dl>
    </div>
  );
}

/**
 * Receitas, saldo do mês e conta: três cards no desktop; no celular, um card com três linhas
 * (`lg:contents` desfaz o card de fora e os filhos viram itens da grade).
 */
function SecondaryKpis({
  report,
  accounts,
}: {
  report: MonthlyReport | undefined;
  accounts: Account[];
}) {
  const account = primaryAccount(accounts, 'checking');
  const balance = account?.balance ?? null;
  const item =
    'flex min-h-11 items-center justify-between gap-3 px-4 py-2.5 lg:flex-col lg:items-start lg:justify-start lg:gap-1 lg:rounded-lg lg:border lg:border-border lg:bg-card lg:p-5';
  const label = 'text-sm font-medium text-muted-foreground';
  const value = 'text-md font-semibold tabular-nums lg:text-xl lg:tracking-tight';
  const context = 'hidden text-sm text-muted-foreground lg:block';

  return (
    <dl className={`${CARD} divide-y divide-border lg:contents`}>
      <div className={item}>
        <dt className={label}>Receitas</dt>
        <dd className="flex flex-col items-end gap-1 lg:items-start">
          {report ? <span className={value}>{formatMoney(report.incomeCents)}</span> : <Pending />}
        </dd>
      </div>
      <div className={item}>
        <dt className={label}>Saldo do mês</dt>
        <dd className="flex flex-col items-end gap-1 lg:items-start">
          {report ? (
            <span className={`${value} ${report.netCents > 0 ? 'text-income' : ''}`}>
              {formatSignedMoney(report.netCents)}
            </span>
          ) : (
            <Pending />
          )}
          <span className={context}>receitas − gastos</span>
        </dd>
      </div>
      <div className={item}>
        <dt className={label}>{balance ? `Conta em ${formatDayMonth(balance.asOf)}` : 'Conta'}</dt>
        <dd className="flex flex-col items-end gap-1 lg:items-start">
          {balance ? (
            <span className={value}>{formatMoneyNegativeOnly(balance.cents)}</span>
          ) : (
            <span className={`${value} text-muted-foreground`}>—</span>
          )}
          <span className={context}>
            {balance ? account?.name : 'Importe um OFX para saber o saldo.'}
          </span>
        </dd>
      </div>
    </dl>
  );
}

// ---------------------------------------------------------------------------------------------
// Quanto ainda posso gastar (Etapa 06, visao-geral.md): todos os limites do mês, estourados no
// topo (ordem da API), até 5 no desktop e 4 no celular; total "livre nos limites"; rodapé "Sem
// limite" com as 3 maiores. Some sem limites no mês; erro de seção quando a query falha.

const HOME_ROWS_DESKTOP = 5;
const HOME_ROWS_MOBILE = 4;
const HOME_UNCAPPED = 3;

const SPENDABLE_TITLE: Record<MonthState, string> = {
  current: 'Quanto ainda posso gastar',
  closed: 'Como fecharam os limites',
  future: 'Quanto vou poder gastar',
};

function spendableContext(status: BudgetStatus, state: MonthState): string {
  const name = monthNameOf(status.month);
  if (state === 'closed') return `${name} · mês fechado`;
  if (state === 'future') return `${name} · só parcelas já lançadas`;
  return `${name} · dia ${status.dayOfMonth} de ${status.daysInMonth}`;
}

/** Cabeçalho: título + contexto; total "Livre nos limites" (desktop à direita, celular embaixo). */
function SpendableHeader({
  desktop,
  title,
  context,
  total,
}: {
  desktop: boolean;
  title: string;
  context: ReactNode;
  total: { label: string; value: ReactNode } | null;
}) {
  const totalView = total ? (
    <p
      className={
        desktop
          ? 'ml-auto flex items-baseline gap-2'
          : 'flex items-baseline justify-between gap-3 pt-1'
      }
    >
      <span className="text-sm text-muted-foreground">{total.label}</span>
      <span className="text-xl font-semibold tabular-nums">{total.value}</span>
    </p>
  ) : null;
  if (desktop) {
    return (
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <CardTitle id="limites-titulo">{title}</CardTitle>
        <span className="text-sm text-muted-foreground tabular-nums">{context}</span>
        {totalView}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-0.5">
      <CardTitle id="limites-titulo">{title}</CardTitle>
      <span className="text-sm text-muted-foreground tabular-nums">{context}</span>
      {totalView}
    </div>
  );
}

/** Legenda: só os itens que se aplicam, em `flex-wrap` sem "·" (nada fica pendurado). */
function SpendableLegend({
  hatch,
  pace,
  entityNote,
}: {
  hatch: boolean;
  pace: boolean;
  entityNote: boolean;
}) {
  if (!hatch && !pace && !entityNote) return null;
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {hatch ? (
        <li>
          <HatchSwatch /> parcelas de compras antigas
        </li>
      ) : null}
      {pace ? (
        <li>
          <PaceMark /> ritmo de hoje
        </li>
      ) : null}
      {entityNote ? <li>o total soma só as categorias</li> : null}
    </ul>
  );
}

/** Rodapé do desktop: "Sem limite:" + as 3 maiores, "e mais N · ver todas". */
function UncappedInline({ status, rows }: { status: BudgetStatus; rows: UncappedRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="flex-1 py-2 text-sm text-muted-foreground">
        Sem limite: nenhum gasto fora dos limites em {monthNameOf(status.month)}.
      </p>
    );
  }
  const top = rows.slice(0, HOME_UNCAPPED);
  const more = rows.length - top.length;
  return (
    <p className="min-w-0 flex-1 py-2 text-sm tabular-nums">
      <span className="font-medium text-muted-foreground">Sem limite: </span>
      {top.map((row, i) => (
        <span key={row.key}>
          {i > 0 ? <span className="text-muted-foreground"> · </span> : null}
          <Link
            to="/lancamentos"
            search={{ mes: status.month, cat: row.cat as 'sem' }}
            aria-label={`${row.label}: ${formatMoney(row.cents)} sem limite. Ver lançamentos`}
            className="rounded-sm underline-offset-4 hover:underline"
          >
            <span className="font-medium text-foreground">{row.label}</span>{' '}
            <span className="whitespace-nowrap text-muted-foreground">
              {formatMoney(row.cents)}
            </span>
          </Link>
        </span>
      ))}
      {more > 0 ? (
        <>
          <span className="text-muted-foreground"> · e mais {more} · </span>
          <Link
            to="/plano"
            search={{ mes: status.month }}
            hash="sem-limite"
            className="rounded-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            ver todas
          </Link>
        </>
      ) : null}
    </p>
  );
}

/** Celular: card próprio com as 3 maiores como linhas-link de 44 px. */
function UncappedCardMobile({ status, rows }: { status: BudgetStatus; rows: UncappedRow[] }) {
  if (rows.length === 0) return null;
  return (
    <div className={`${CARD} flex flex-col p-4`}>
      <h3 className="text-md font-semibold">Sem limite</h3>
      <ul className="flex flex-col">
        {rows.slice(0, HOME_UNCAPPED).map((row) => (
          <li key={row.key}>
            <Link
              to="/lancamentos"
              search={{ mes: status.month, cat: row.cat as 'sem' }}
              aria-label={`${row.label}: ${formatMoney(row.cents)} sem limite. Ver lançamentos`}
              className="-mx-2 flex min-h-11 items-center gap-2 rounded-md px-2 hover:bg-muted"
            >
              <UncappedMark row={row} icon={false} />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{row.label}</span>
              <span className="shrink-0 text-sm tabular-nums">{formatMoney(row.cents)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {rows.length > HOME_UNCAPPED ? (
        <Link
          to="/plano"
          search={{ mes: status.month }}
          hash="sem-limite"
          className={`${TEXT_LINK} self-start`}
        >
          Ver todas ({rows.length}) no plano →
        </Link>
      ) : null}
    </div>
  );
}

/** "Ver os 7 limites no plano →", "(mais 2 em atenção)" se algum alerta ficou escondido. */
function planLinkText(items: BudgetStatus['items'], shown: number): string {
  const hidden = items.slice(shown);
  if (hidden.length === 0) return 'Ver plano →';
  const alerts = hidden.filter((i) => i.status === 'attention' || i.status === 'over');
  const extra = alerts.length > 0 ? ` (mais ${alerts.length} com alerta)` : '';
  return `Ver os ${items.length} limites no plano${extra} →`;
}

function SpendableFrame({
  desktop,
  busy,
  children,
}: {
  desktop: boolean;
  busy: boolean;
  children: ReactNode;
}) {
  // Celular: o cabeçalho fica sobre o `background` e cada limite é um card (card dentro de card não).
  return (
    <section
      aria-labelledby="limites-titulo"
      aria-busy={busy || undefined}
      className={
        desktop
          ? `${CARD_PADDED} flex flex-col gap-3 lg:col-span-12`
          : 'flex min-w-0 flex-col gap-2'
      }
    >
      {children}
    </section>
  );
}

function SpendableCard({ month }: { month: string }) {
  const status = useQuery(budgetsStatusQuery(month));
  const desktop = useDesktop();
  const title = SPENDABLE_TITLE.current;

  if (status.isPending) {
    return (
      <SpendableFrame desktop={desktop} busy>
        <SpendableHeader
          desktop={desktop}
          title={title}
          context={<Pending />}
          total={{ label: 'Livre nos limites', value: <Pending /> }}
        />
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((i) => (
            <Placeholder key={i} className={desktop ? 'h-14' : 'h-[120px]'} />
          ))}
        </div>
      </SpendableFrame>
    );
  }
  if (status.isError && !status.data) {
    return (
      <SpendableFrame desktop={desktop} busy={false}>
        <SpendableHeader desktop={desktop} title={title} context={null} total={null} />
        <SectionError
          error={status.error}
          onRetry={() => void status.refetch()}
          busy={status.isFetching}
        />
      </SpendableFrame>
    );
  }

  const data = status.data;
  // Sem limites no mês: o card não aparece (o convite mora no Plano).
  if (data.items.length === 0) return null;
  const state = monthStateOf(data.month, data.today);
  const pace = paceOf(data, state);
  const shown = data.items.slice(0, desktop ? HOME_ROWS_DESKTOP : HOME_ROWS_MOBILE);
  const categories = hasCategoryBudget(data.items);
  const uncapped = uncappedRows(data);
  const total = categories
    ? {
        label: state === 'closed' ? 'Sobrou nos limites' : 'Livre nos limites',
        value: formatMoney(data.freeTotalCents),
      }
    : null;
  const planLink = (
    <Link
      to="/plano"
      search={{ mes: data.month }}
      className={`${TEXT_LINK} ${desktop ? 'ml-auto shrink-0' : 'self-start'}`}
    >
      {planLinkText(data.items, shown.length)}
    </Link>
  );

  return (
    <SpendableFrame desktop={desktop} busy={status.isPlaceholderData}>
      <SpendableHeader
        desktop={desktop}
        title={SPENDABLE_TITLE[state]}
        context={spendableContext(data, state)}
        total={total}
      />
      <SpendableLegend
        hatch={hasCommitted(shown, state)}
        pace={pace !== null}
        entityNote={categories && data.items.some((i) => i.target.type === 'merchant')}
      />
      <ul className={desktop ? 'flex flex-col' : 'flex flex-col gap-2'}>
        {shown.map((item) => (
          <li key={item.budgetId}>
            <BudgetRow
              item={item}
              month={data.month}
              state={state}
              pace={pace}
              layout={desktop ? 'home' : 'stacked'}
              card={!desktop}
            />
          </li>
        ))}
      </ul>
      {desktop ? (
        <div className="flex min-h-11 flex-wrap items-center gap-x-4 border-t border-border pt-1">
          {state === 'future' && uncapped.length === 0 ? (
            <span className="flex-1" />
          ) : (
            <UncappedInline status={data} rows={uncapped} />
          )}
          {planLink}
        </div>
      ) : (
        <>
          {planLink}
          <UncappedCardMobile status={data} rows={uncapped} />
        </>
      )}
    </SpendableFrame>
  );
}

// ---------------------------------------------------------------------------------------------
// Aviso "sem categoria"

function UncategorizedNotice({ report }: { report: MonthlyReport }) {
  const desktop = useDesktop();
  // `count` já soma saídas e entradas sem categoria (contrato). O valor é o mesmo da linha "Sem
  // categoria" do card de categorias (`expensesCents`); entradas pendentes aparecem à parte.
  const { count, expensesCents, inflowCount, inflowCents } = report.uncategorized;
  if (count === 0) return null;
  const noun = count === 1 ? 'lançamento sem categoria' : 'lançamentos sem categoria';
  return (
    <section
      aria-label="Lançamentos sem categoria"
      className="flex flex-col gap-3 rounded-md border border-border bg-muted px-3.5 py-3 lg:col-span-12 lg:flex-row lg:items-center lg:gap-4 lg:py-2"
    >
      <p className="flex flex-1 items-start gap-2.5 text-sm">
        <Tag
          size={20}
          strokeWidth={1.75}
          aria-hidden="true"
          className="shrink-0 text-muted-foreground"
        />
        <span>
          <strong className="font-semibold tabular-nums">
            {formatCount(count)} {noun}
          </strong>{' '}
          em {monthNameOf(report.month)}
          {inflowCount > 0 ? (
            <>
              : <span className="tabular-nums">{formatMoney(expensesCents)}</span> em gastos e{' '}
              <span className="tabular-nums">{formatMoney(inflowCents)}</span> em entradas.
            </>
          ) : (
            <>
              {' '}
              (<span className="tabular-nums">{formatMoney(expensesCents)}</span>).
            </>
          )}
        </span>
      </p>
      <div className="flex flex-wrap items-start gap-2 pl-[30px] lg:pl-0">
        <Link
          to="/lancamentos"
          search={{ mes: report.month, cat: 'sem' }}
          className="inline-flex min-h-11 items-center rounded-md border border-input bg-card px-4 text-base font-medium hover:bg-muted"
        >
          Ver
        </Link>
        <CopyButton
          text={ORGANIZE_REQUEST}
          label={desktop ? 'Copiar pedido para o Claude' : 'Copiar pedido'}
          ariaLabel="Copiar pedido para o Claude"
          announce="Pedido copiado"
        />
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Gasto por categoria (lista de barras em HTML + SVG; não é Recharts)

interface CategoryRow {
  key: string;
  name: string;
  cents: number;
  color: string | null;
  icon: string | null;
  /** `cat` do link; `null` = "Demais categorias" (não é link). */
  filter: string | null;
  /** Linha de apoio do agregado: até 2 nomes + "e mais N" (só os nomes truncam). */
  sub?: { names: string; more: number };
}

const MAX_GROUPS = 6;

function categoryRows(report: MonthlyReport): CategoryRow[] {
  const groups = report.expensesByCategory.filter((g) => g.cents > 0);
  const rows: CategoryRow[] = groups.slice(0, MAX_GROUPS).map((g) => ({
    key: g.category.id,
    name: g.category.name,
    cents: g.cents,
    color: g.category.color,
    icon: g.category.icon,
    filter: g.category.id,
  }));
  if (report.uncategorized.expensesCents > 0) {
    rows.push({
      key: 'sem',
      name: 'Sem categoria',
      cents: report.uncategorized.expensesCents,
      color: null,
      icon: 'Tag',
      filter: 'sem',
    });
  }
  rows.sort((a, b) => b.cents - a.cents);
  const rest = groups.slice(MAX_GROUPS);
  if (rest.length > 0) {
    const names = rest.slice(0, 2).map((g) => g.category.name);
    const more = rest.length - names.length;
    // Não se chama "Outros": a taxonomia tem um grupo real com esse nome (visao-geral.md).
    rows.push({
      key: 'demais',
      name: 'Demais categorias',
      cents: rest.reduce((sum, g) => sum + g.cents, 0),
      color: null,
      icon: 'Layers',
      filter: null,
      sub: { names: names.join(more > 0 ? ', ' : ' e '), more },
    });
  }
  return rows;
}

function Bar({ ratio, neutral }: { ratio: number; neutral: boolean }) {
  const width = Math.max(ratio * 100, 0.6);
  return (
    <svg aria-hidden="true" className="block h-2.5 w-full" preserveAspectRatio="none">
      <rect
        x="0"
        y="0"
        height="10"
        rx="4"
        width={`${width}%`}
        fill={neutral ? 'var(--cat-neutral)' : 'var(--chart-expense)'}
      />
    </svg>
  );
}

function CategoryRowView({
  row,
  max,
  total,
  month,
}: {
  row: CategoryRow;
  max: number;
  total: number;
  month: string;
}) {
  const share = formatShare(row.cents, total);
  const neutral = row.color === null;
  const content = (
    <>
      <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-2">
        {row.color ? (
          <CategoryDot color={row.color as Parameters<typeof CategoryDot>[0]['color']} />
        ) : (
          <CategoryDot color="cat-neutral" />
        )}
        {row.icon ? <CategoryIcon icon={row.icon} className="text-muted-foreground" /> : null}
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">{row.name}</span>
          {row.sub ? (
            <span className="flex min-w-0 text-xs text-muted-foreground">
              <span className="truncate" title={row.sub.names}>
                {row.sub.names}
              </span>
              {row.sub.more > 0 ? (
                <span className="shrink-0 whitespace-pre"> e mais {row.sub.more}</span>
              ) : null}
            </span>
          ) : null}
        </span>
      </span>
      <span className="col-span-3 col-start-1 row-start-2 lg:col-span-1 lg:col-start-2 lg:row-start-1">
        <Bar ratio={max > 0 ? row.cents / max : 0} neutral={neutral} />
      </span>
      <span className="col-start-2 row-start-1 text-right text-sm font-medium tabular-nums lg:col-start-3">
        {formatMoney(row.cents)}
      </span>
      <span className="col-start-3 row-start-1 text-right text-xs text-muted-foreground tabular-nums lg:col-start-4">
        {share}
      </span>
    </>
  );
  const grid =
    '-mx-2 grid grid-cols-[minmax(0,1fr)_auto_40px] items-center gap-x-3 gap-y-1.5 rounded-md px-2 py-2 lg:min-h-11 lg:grid-cols-[168px_minmax(0,1fr)_112px_40px] lg:gap-y-0 lg:py-1.5';
  if (row.filter === null) {
    return <li className={`${grid} min-h-[52px]`}>{content}</li>;
  }
  return (
    <li>
      <Link
        to="/lancamentos"
        search={{ mes: month, cat: row.filter as 'sem' }}
        aria-label={`${row.name}: ${formatMoney(row.cents)}, ${share} dos gastos. Ver lançamentos`}
        className={`${grid} min-h-[52px] hover:bg-muted`}
      >
        {content}
      </Link>
    </li>
  );
}

function CategoriesCard({ report, busy }: { report: MonthlyReport; busy: boolean }) {
  const rows = categoryRows(report);
  const max = Math.max(0, ...rows.map((r) => r.cents));
  return (
    <section
      aria-labelledby="categorias-titulo"
      aria-busy={busy || undefined}
      className={`${CARD_PADDED} flex flex-col gap-3 lg:col-span-7`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <CardTitle id="categorias-titulo">Gasto por categoria</CardTitle>
        <span className="text-md font-medium text-muted-foreground tabular-nums">
          {formatMoney(report.expensesCents)}
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nenhum gasto em {monthNameOf(report.month)}.
        </p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((row) => (
            <CategoryRowView
              key={row.key}
              row={row}
              max={max}
              total={report.expensesCents}
              month={report.month}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Maiores entidades do mês

const TOP_MERCHANTS = 6;

function TopMerchantsCard({ report, busy }: { report: MonthlyReport; busy: boolean }) {
  const top = report.topMerchants.filter((m) => m.cents > 0).slice(0, TOP_MERCHANTS);
  const max = Math.max(0, ...top.map((m) => m.cents));
  return (
    <section
      aria-labelledby="entidades-titulo"
      aria-busy={busy || undefined}
      className={`${CARD_PADDED} flex flex-col gap-3 lg:col-span-7`}
    >
      <CardTitle id="entidades-titulo">Maiores entidades do mês</CardTitle>
      {top.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nenhum gasto com entidade em {monthNameOf(report.month)}.
        </p>
      ) : (
        <ol className="flex flex-col">
          {top.map(({ merchant, cents, count }) => (
            <li key={merchant.id}>
              <Link
                to="/lancamentos"
                search={{ mes: report.month, entidade: merchant.id }}
                aria-label={`${merchant.displayName}: ${formatMoney(cents)} em ${plural(count, 'lançamento', 'lançamentos')}. Ver lançamentos`}
                className="-mx-2 grid min-h-[52px] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 rounded-md px-2 py-2 hover:bg-muted"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-md font-medium">{merchant.displayName}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {plural(count, 'lançamento', 'lançamentos')} ·{' '}
                    {formatShare(cents, report.expensesCents)} dos gastos
                  </span>
                </span>
                <span className="text-right text-md font-medium tabular-nums">
                  {formatMoney(cents)}
                </span>
                <span className="col-span-2">
                  <svg aria-hidden="true" className="block h-1 w-full">
                    <rect
                      x="0"
                      y="0"
                      height="4"
                      rx="2"
                      width={`${Math.max((cents / max) * 100, 0.6)}%`}
                      fill="var(--chart-expense)"
                    />
                  </svg>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      )}
      <Link to="/entidades" search={{ mes: report.month }} className={`${TEXT_LINK} self-start`}>
        Todas as entidades →
      </Link>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Pix no crédito: quanto custou pagar Pix com o cartão (cobrado − enviado)

function PixCostBar({ principal, charged }: { principal: number; charged: number }) {
  if (charged <= 0) return null;
  const p = Math.min(100, (principal / charged) * 100);
  return (
    <svg aria-hidden="true" className="block h-2.5 w-full">
      <rect x="0" y="0" height="10" rx="4" width="100%" fill="var(--interest)" />
      <rect
        x="0"
        y="0"
        height="10"
        rx="4"
        width={`${p}%`}
        fill="var(--chart-expense)"
        stroke="var(--card)"
        strokeWidth="3"
        paintOrder="stroke"
      />
    </svg>
  );
}

function PixCreditCard({
  query,
  month,
}: {
  query: {
    data?: PixCreditCost;
    isPending: boolean;
    isError: boolean;
    error: unknown;
    isFetching: boolean;
    isPlaceholderData: boolean;
    refetch: () => unknown;
  };
  month: string;
}) {
  let body: ReactNode;
  if (query.isPending) {
    body = <Placeholder className="h-[188px]" />;
  } else if (query.isError || !query.data) {
    body = (
      <SectionError
        error={query.error}
        onRetry={() => void query.refetch()}
        busy={query.isFetching}
      />
    );
  } else if (query.data.count === 0) {
    body = (
      <p className="text-sm text-muted-foreground">
        Nenhum Pix pago com o cartão em {monthNameOf(month)}.
      </p>
    );
  } else {
    const data = query.data;
    const incomplete = data.items.some((i) => !i.complete);
    const payees = data.byPayee.filter((p) => p.costCents > 0).slice(0, 3);
    body = (
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <p className="flex items-baseline gap-2">
            <span className="inline-flex items-center gap-1.5 text-xl font-semibold tracking-tight text-interest tabular-nums">
              <Percent
                size={18}
                strokeWidth={2}
                aria-hidden="true"
                className="shrink-0 self-center"
              />
              {formatMoney(data.costCents)}
            </span>
            {data.costRateBps !== null ? (
              <span className="text-sm font-medium text-interest tabular-nums">
                +{formatBps(data.costRateBps)}
              </span>
            ) : null}
          </p>
          <p className="text-sm text-muted-foreground">
            custo de {plural(data.count, 'Pix', 'Pix')} pagos no cartão
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <PixCostBar principal={data.principalCents} charged={data.chargedCents} />
          <dl className="grid grid-cols-[auto_1fr] text-xs text-muted-foreground tabular-nums [&>dt]:pr-3">
            <dt className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-chart-expense" />
              Enviado
            </dt>
            <dd className="text-right text-foreground">{formatMoney(data.principalCents)}</dd>
            <dt className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-interest" />
              Custo
            </dt>
            <dd className="text-right text-interest">{formatMoney(data.costCents)}</dd>
            {/* Divisor de largura total: borda no dt e no dd, sem gap entre as colunas. */}
            <dt className="mt-1 border-t border-border pt-1 pl-4">Cobrado no cartão</dt>
            <dd className="mt-1 border-t border-border pt-1 text-right text-foreground">
              {formatMoney(data.chargedCents)}
            </dd>
          </dl>
        </div>
        {payees.length > 0 ? (
          <div className="flex flex-col gap-1">
            <h3 className="text-sm font-medium text-muted-foreground">Mais caros</h3>
            <ul className="flex flex-col">
              {payees.map((p) => {
                const name =
                  p.merchant?.displayName ??
                  (p.source === 'limit_conversion' ? 'Limite convertido em saldo' : p.payee);
                const inner = (
                  <>
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-md font-medium">{name}</span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {formatMoney(p.principalCents)} enviados
                      </span>
                    </span>
                    <span className="flex flex-col items-end">
                      <span className="text-md font-medium text-interest tabular-nums">
                        +{formatMoney(p.costCents)}
                      </span>
                      {p.costRateBps !== null ? (
                        <span className="text-xs text-interest tabular-nums">
                          {formatBps(p.costRateBps)}
                        </span>
                      ) : null}
                    </span>
                  </>
                );
                const cls =
                  '-mx-2 flex min-h-[52px] items-center justify-between gap-3 rounded-md px-2 py-1.5';
                return (
                  <li key={`${p.source}:${p.merchant?.id ?? p.payee}`}>
                    {p.merchant ? (
                      <Link
                        to="/lancamentos"
                        search={{ mes: month, entidade: p.merchant.id }}
                        className={`${cls} hover:bg-muted`}
                      >
                        {inner}
                      </Link>
                    ) : (
                      <div className={cls}>{inner}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        {incomplete ? (
          <p className="text-xs text-muted-foreground">
            Há Pix parcelado com parcelas em faturas ainda não importadas: o custo pode subir.
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <section
      aria-labelledby="pix-titulo"
      aria-busy={query.isPlaceholderData || undefined}
      className={`${CARD_PADDED} flex flex-col gap-3 lg:col-span-5`}
    >
      <CardTitle id="pix-titulo">Pix no crédito</CardTitle>
      {body}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Últimos 6 meses

function MonthsCard({
  months,
  isPending,
  isError,
  error,
  isFetching,
  refetch,
  month,
}: {
  months: OverviewMonth[] | undefined;
  isPending: boolean;
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  refetch: () => unknown;
  month: string;
}) {
  const desktop = useDesktop();
  const navigate = useNavigate();
  let body: ReactNode;
  if (isPending) body = <Placeholder className="h-[240px]" />;
  else if (isError || !months)
    body = <SectionError error={error} onRetry={() => void refetch()} busy={isFetching} />;
  else
    body = (
      <Suspense fallback={<Placeholder className={desktop ? 'h-[240px]' : 'h-[200px]'} />}>
        <MonthsChart
          months={months}
          selected={month}
          compact={!desktop}
          onSelect={(m) => void navigate({ to: '/', search: { mes: m } })}
        />
      </Suspense>
    );
  return (
    <section
      aria-labelledby="meses-titulo"
      className={`${CARD_PADDED} flex flex-col gap-3 lg:col-span-12`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <CardTitle id="meses-titulo">Últimos 6 meses</CardTitle>
        {months ? <MonthsChartLegend months={months} /> : null}
      </div>
      {body}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Página

function NoMonthData({ month, latest }: { month: string; latest: string }) {
  return (
    <section className={`${CARD_PADDED} flex flex-col items-start gap-1 lg:col-span-12`}>
      <p className="text-md">Nenhum lançamento em {formatMonthInline(month)}.</p>
      {latest !== month ? (
        <Link to="/" search={{ mes: latest }} className={TEXT_LINK}>
          Ir para {formatMonthLong(latest)}
        </Link>
      ) : null}
    </section>
  );
}

function OverviewLoading() {
  return (
    <>
      <PageHeader title="Visão geral">
        <p className="text-sm text-muted-foreground">…</p>
      </PageHeader>
      <div aria-busy="true" className="grid gap-4 lg:grid-cols-12 lg:gap-5">
        <div className="grid gap-4 lg:col-span-12 lg:grid-cols-[1.6fr_1fr_1fr_1fr] lg:gap-5">
          <SpendingKpi report={undefined} previous={undefined} />
          <SecondaryKpis report={undefined} accounts={[]} />
        </div>
        <section className={`${CARD_PADDED} flex flex-col gap-3 lg:col-span-7`}>
          <CardTitle>Gasto por categoria</CardTitle>
          <Placeholder className="h-[300px]" />
        </section>
        <section className={`${CARD_PADDED} flex flex-col gap-3 lg:col-span-5`}>
          <CardTitle>Próximas faturas</CardTitle>
          <Placeholder className="h-[168px]" />
        </section>
      </div>
    </>
  );
}

export function OverviewPage() {
  useDocumentTitle('Visão geral');
  const accounts = useQuery(accountsQuery);

  if (accounts.isError) {
    return (
      <>
        <PageHeader title="Visão geral" />
        <SectionError
          error={accounts.error}
          onRetry={() => void accounts.refetch()}
          busy={accounts.isFetching}
        />
      </>
    );
  }
  if (accounts.isPending) return <OverviewLoading />;
  if (isEmptyLedger(accounts.data.items)) {
    return (
      <>
        <PageHeader title="Visão geral" />
        <NothingImported withAlert />
      </>
    );
  }
  return <OverviewView accounts={accounts.data.items} />;
}

function OverviewView({ accounts }: { accounts: Account[] }) {
  const search = route.useSearch();
  const today = todayCivil();
  const lastDates = accounts.map((a) => a.lastTransactionDate);
  const latestMonth = defaultMonth(lastDates, today);
  const month = search.mes ?? latestMonth;
  const maxMonth = [
    monthOf(today),
    ...lastDates.filter((d): d is string => d !== null).map(monthOf),
  ]
    .sort()
    .at(-1) as string;
  const minMonth = accounts
    .map((a) => a.firstTransactionDate)
    .filter((d): d is string => d !== null)
    .map(monthOf)
    .sort()
    .at(0);

  const monthly = useQuery(monthlyReportQuery(month));
  const overview = useQuery(overviewReportQuery(month, 6));
  const pix = useQuery(pixCreditCostQuery(month));

  const report = monthly.data;
  const previous = overview.data?.find((m) => m.month === addMonths(month, -1));
  const busy = monthly.isPlaceholderData;
  const empty = report !== undefined && !busy && report.transactionCount === 0;

  return (
    <>
      <PageHeader
        title="Visão geral"
        actions={<MonthPicker month={month} maxMonth={maxMonth} minMonth={minMonth} />}
      >
        <UpdatedLine accounts={accounts} />
      </PageHeader>
      <SyncAlert />
      <div className="grid gap-4 lg:grid-cols-12 lg:gap-5" aria-busy={busy || undefined}>
        {monthly.isError && !report ? (
          <div className="lg:col-span-12">
            <SectionError
              error={monthly.error}
              onRetry={() => void monthly.refetch()}
              busy={monthly.isFetching}
            />
          </div>
        ) : empty ? (
          <NoMonthData month={month} latest={latestMonth} />
        ) : (
          <>
            <div className="grid gap-4 lg:col-span-12 lg:grid-cols-[1.6fr_1fr_1fr_1fr] lg:gap-5">
              <SpendingKpi report={report} previous={previous} />
              <SecondaryKpis report={report} accounts={accounts} />
            </div>
            <SpendableCard month={month} />
            {report ? <UncategorizedNotice report={report} /> : null}
            {report ? (
              <CategoriesCard report={report} busy={busy} />
            ) : (
              <section className={`${CARD_PADDED} flex flex-col gap-3 lg:col-span-7`}>
                <CardTitle>Gasto por categoria</CardTitle>
                <Placeholder className="h-[300px]" />
              </section>
            )}
          </>
        )}
        <UpcomingInvoices accounts={accounts} />
        <MonthsCard
          months={overview.data}
          isPending={overview.isPending}
          isError={overview.isError}
          error={overview.error}
          isFetching={overview.isFetching}
          refetch={overview.refetch}
          month={month}
        />
        {report && !empty ? <TopMerchantsCard report={report} busy={busy} /> : null}
        {!empty ? <PixCreditCard query={pix} month={month} /> : null}
      </div>
    </>
  );
}
