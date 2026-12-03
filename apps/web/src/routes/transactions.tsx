import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import type { Account, Category } from '@yufin/contracts';
import { ChevronDown, SlidersHorizontal, X } from 'lucide-react';
import {
  type ChangeEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { NeutralButton } from '../components/button.tsx';
import { NothingImported } from '../components/empty-state.tsx';
import { MonthPicker } from '../components/month-picker.tsx';
import { PageHeader } from '../components/page-header.tsx';
import { SearchBox } from '../components/search-box.tsx';
import {
  type TransactionContext,
  TransactionDayCards,
  TransactionTable,
  transactionContext,
} from '../components/transaction-list.tsx';
import {
  CARD,
  PlaceholderRows,
  SectionError,
  TEXT_LINK,
  useDesktop,
  useDocumentTitle,
} from '../components/ui.tsx';
import {
  defaultMonth,
  formatMonthInline,
  formatMonthLong,
  invoiceMonthLabel,
  monthName,
  monthOf,
  monthRange,
  todayCivil,
} from '../format.ts';
import {
  accountShortName,
  accountsQuery,
  categoriesQuery,
  categoryTree,
  invoiceQuery,
  invoicesQuery,
  isEmptyLedger,
  merchantQuery,
  type TransactionFilters,
  transactionsQuery,
} from '../queries.ts';
import type { TransactionKindFilter, TransactionsSearch } from '../search.ts';

// Lançamentos (docs/ux/telas/lancamentos.md): tabela no desktop, cards por dia no celular, filtros
// nativos na URL (`mes`, `fatura`, `q`, `conta`, `tipo`, `cat`, `entidade`, `periodo`) e "Mostrar
// mais". O chip de categoria troca a categoria de forma otimista, com "Desfazer" no toast.

const route = getRouteApi('/_app/lancamentos');

const KIND_OPTIONS: { value: TransactionKindFilter; label: string }[] = [
  { value: 'regular', label: 'Gastos e entradas' },
  { value: 'transfer', label: 'Transferências' },
  { value: 'debt_movement', label: 'Movimento de dívida' },
];

const KIND_LABEL: Record<TransactionKindFilter, string> = {
  regular: 'Gastos e entradas',
  transfer: 'Transferências',
  debt_movement: 'Movimento de dívida',
};

type SearchUpdate = (prev: TransactionsSearch) => TransactionsSearch;

function useSearchNavigate() {
  const navigate = useNavigate();
  return (update: SearchUpdate, replace = false) =>
    void navigate({ to: '/lancamentos', search: update, replace });
}

// ---------------------------------------------------------------------------------------------
// Filtros

interface SelectOption {
  value: string;
  label: string;
}

type SelectEntry = SelectOption | { group: string; options: SelectOption[] };

/** `<select>` nativo estilizado (borda `input`, chevron próprio). Valor ≠ padrão: borda primary. */
function FilterSelect({
  label,
  visibleLabel = false,
  value,
  allLabel,
  options,
  onChange,
  className = '',
}: {
  label: string;
  visibleLabel?: boolean;
  value: string;
  allLabel: string;
  options: SelectEntry[];
  onChange: (value: string) => void;
  className?: string;
}) {
  const id = useId();
  const active = value !== '';
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className={visibleLabel ? 'text-sm font-medium' : 'sr-only'}>
        {label}
      </label>
      <div className="relative">
        <select
          id={id}
          value={value}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => onChange(e.target.value)}
          className={`select-native h-11 w-full rounded-md border bg-card pr-10 pl-3.5 text-base text-foreground ${active ? 'border-primary font-medium' : 'border-input'}`}
        >
          <option value="">{allLabel}</option>
          {options.map((o) =>
            'group' in o ? (
              <optgroup key={o.group} label={o.group}>
                {o.options.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </optgroup>
            ) : (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ),
          )}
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

/** Busca na descrição (`replace`: digitar não enche o histórico). */
function DescriptionSearch({ value, className }: { value: string | undefined; className: string }) {
  const update = useSearchNavigate();
  return (
    <SearchBox
      value={value}
      onSearch={(q) => update((s) => ({ ...s, q }), true)}
      placeholder="Buscar descrição"
      ariaLabel="Buscar na descrição"
      className={className}
    />
  );
}

function accountOptions(accounts: Account[]) {
  // A Caixinha (conta `savings`) não tem lançamentos: filtrar por ela daria sempre vazio.
  return accounts.filter((a) => a.kind !== 'savings').map((a) => ({ value: a.id, label: a.name }));
}

/** "Sem categoria" + um `<optgroup>` por grupo; a 1ª opção do grupo filtra o grupo inteiro. */
function categoryOptions(categories: Category[]): SelectEntry[] {
  return [
    { value: 'sem', label: 'Sem categoria' },
    ...categoryTree(categories).map(({ group, children }) =>
      children.length === 0
        ? { value: group.id, label: group.name }
        : {
            group: group.name,
            options: [
              { value: group.id, label: `${group.name} (todas)` },
              ...children.map((c) => ({ value: c.id, label: c.name })),
            ],
          },
    ),
  ];
}

function categoryLabel(categories: Category[], value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (value === 'sem') return 'Sem categoria';
  return categories.find((c) => c.id === value)?.name;
}

function useCategoryOptions() {
  const categories = useQuery(categoriesQuery);
  const list = categories.data ?? [];
  return { list, options: useMemo(() => categoryOptions(list), [list]) };
}

/** Pílula removível (filtro ativo), alvo 44. */
function FilterPill({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={`Remover filtro ${label}`}
      className="inline-flex min-h-11 max-w-full items-center"
    >
      <span className="inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-full bg-muted pr-2 pl-3 text-sm font-medium hover:bg-border">
        <span className="truncate">{label}</span>
        <X size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
      </span>
    </button>
  );
}

/** Pílula da entidade filtrada (o apelido vem da API). */
function MerchantPill({ id }: { id: string }) {
  const update = useSearchNavigate();
  const merchant = useQuery(merchantQuery(id));
  const label = merchant.data ? merchant.data.displayName : 'Entidade';
  return (
    <FilterPill
      label={label}
      onRemove={() => update((s) => ({ ...s, entidade: undefined, periodo: undefined }))}
    />
  );
}

const hasActiveFilters = (s: TransactionsSearch) =>
  Boolean(s.q || s.conta || s.tipo || s.cat || s.entidade);

function ClearFiltersButton({ onClear }: { onClear: () => void }) {
  return (
    <button type="button" onClick={onClear} className={TEXT_LINK}>
      Limpar filtros
    </button>
  );
}

function DesktopFilters({
  search,
  accounts,
  onClear,
}: {
  search: TransactionsSearch;
  accounts: Account[];
  onClear: () => void;
}) {
  const update = useSearchNavigate();
  const hasFilters = hasActiveFilters(search);
  const categories = useCategoryOptions();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <DescriptionSearch value={search.q} className="w-[280px]" />
      <FilterSelect
        label="Conta"
        value={search.conta ?? ''}
        allLabel="Todas as contas"
        options={accountOptions(accounts)}
        onChange={(v) => update((s) => ({ ...s, conta: v || undefined }))}
        className="w-[172px]"
      />
      <FilterSelect
        label="Tipo"
        value={search.tipo ?? ''}
        allLabel="Todos os tipos"
        options={KIND_OPTIONS}
        onChange={(v) =>
          update((s) => ({ ...s, tipo: (v || undefined) as TransactionKindFilter | undefined }))
        }
        className="w-[172px]"
      />
      <FilterSelect
        label="Categoria"
        value={search.cat ?? ''}
        allLabel="Todas as categorias"
        options={categories.options}
        onChange={(v) => update((s) => ({ ...s, cat: (v || undefined) as typeof s.cat }))}
        className="w-[200px]"
      />
      {search.entidade ? <MerchantPill id={search.entidade} /> : null}
      {hasFilters ? (
        <div className="ml-auto">
          <ClearFiltersButton onClear={onClear} />
        </div>
      ) : null}
    </div>
  );
}

/** Celular: busca + botão "Filtros" (folha inferior com os selects) + pílulas removíveis. */
function MobileFilters({ search, accounts }: { search: TransactionsSearch; accounts: Account[] }) {
  const update = useSearchNavigate();
  const sheetId = useId();
  const titleId = useId();
  const categories = useCategoryOptions();
  const activeCount = (search.conta ? 1 : 0) + (search.tipo ? 1 : 0) + (search.cat ? 1 : 0);
  const account = accounts.find((a) => a.id === search.conta);
  const catLabel = categoryLabel(categories.list, search.cat);

  const pills: { key: string; label: string; remove: () => void }[] = [];
  if (account) {
    pills.push({
      key: 'conta',
      label: accountShortName(account),
      remove: () => update((s) => ({ ...s, conta: undefined })),
    });
  }
  if (search.tipo) {
    pills.push({
      key: 'tipo',
      label: KIND_LABEL[search.tipo],
      remove: () => update((s) => ({ ...s, tipo: undefined })),
    });
  }
  if (search.cat) {
    pills.push({
      key: 'cat',
      label: catLabel ?? 'Categoria',
      remove: () => update((s) => ({ ...s, cat: undefined })),
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        <DescriptionSearch value={search.q} className="min-w-0 flex-1" />
        <button
          type="button"
          popoverTarget={sheetId}
          aria-label={
            activeCount === 0
              ? 'Filtros'
              : `Filtros, ${activeCount} ${activeCount === 1 ? 'ativo' : 'ativos'}`
          }
          className={`inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-md border bg-card px-3 text-base font-medium text-foreground hover:bg-muted ${activeCount ? 'border-primary' : 'border-input'}`}
        >
          <SlidersHorizontal size={20} strokeWidth={1.75} aria-hidden="true" />
          {activeCount ? <span className="tabular-nums">{activeCount}</span> : null}
        </button>
      </div>
      {pills.length || search.entidade ? (
        <ul className="flex flex-wrap gap-x-2">
          {search.entidade ? (
            <li className="max-w-full">
              <MerchantPill id={search.entidade} />
            </li>
          ) : null}
          {pills.map((pill) => (
            <li key={pill.key} className="max-w-full">
              <FilterPill label={pill.label} onRemove={pill.remove} />
            </li>
          ))}
        </ul>
      ) : null}
      <div
        id={sheetId}
        popover="auto"
        role="dialog"
        aria-labelledby={titleId}
        className="sheet-popover border border-border bg-popover p-4 text-popover-foreground shadow-popover"
      >
        <div className="flex flex-col gap-4">
          <h2 id={titleId} className="text-lg font-semibold">
            Filtros
          </h2>
          <FilterSelect
            label="Conta"
            visibleLabel
            value={search.conta ?? ''}
            allLabel="Todas as contas"
            options={accountOptions(accounts)}
            onChange={(v) => update((s) => ({ ...s, conta: v || undefined }))}
          />
          <FilterSelect
            label="Tipo"
            visibleLabel
            value={search.tipo ?? ''}
            allLabel="Todos os tipos"
            options={KIND_OPTIONS}
            onChange={(v) =>
              update((s) => ({ ...s, tipo: (v || undefined) as TransactionKindFilter | undefined }))
            }
          />
          <FilterSelect
            label="Categoria"
            visibleLabel
            value={search.cat ?? ''}
            allLabel="Todas as categorias"
            options={categories.options}
            onChange={(v) => update((s) => ({ ...s, cat: (v || undefined) as typeof s.cat }))}
          />
          <button
            type="button"
            popoverTarget={sheetId}
            popoverTargetAction="hide"
            className="inline-flex h-12 w-full items-center justify-center rounded-md bg-primary px-4 text-base font-medium text-primary-foreground hover:bg-primary/90 active:bg-primary/85"
          >
            Pronto
          </button>
        </div>
      </div>
    </div>
  );
}

/** Chip "Fatura de outubro ×" no lugar do seletor de mês; o × volta ao mês da fatura. */
function InvoiceChip({ invoiceId }: { invoiceId: string }) {
  const invoice = useQuery(invoiceQuery(invoiceId));
  const label = invoice.data ? `Fatura de ${invoiceMonthLabel(invoice.data.dueDate)}` : 'Fatura';
  const backMonth = invoice.data ? monthOf(invoice.data.periodEnd) : undefined;
  return (
    <Link
      to="/lancamentos"
      search={(s) => ({ ...s, fatura: undefined, mes: backMonth ?? s.mes })}
      aria-label={`${label}. Remover filtro de fatura`}
      className="inline-flex min-h-11 items-center lg:pl-3"
    >
      <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-muted pr-2 pl-3 text-sm font-medium">
        {label}
        <X size={14} strokeWidth={1.75} aria-hidden="true" />
      </span>
    </Link>
  );
}

/** "Todos os meses ×" no lugar do seletor (vindo de Entidades); o × volta ao mês. */
function AllTimeChip({ month }: { month: string }) {
  return (
    <Link
      to="/lancamentos"
      search={(s) => ({ ...s, periodo: undefined, mes: s.mes ?? month })}
      aria-label="Todos os meses. Voltar ao mês"
      className="inline-flex min-h-11 items-center lg:pl-3"
    >
      <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-muted pr-2 pl-3 text-sm font-medium hover:bg-border">
        Todos os meses
        <X size={14} strokeWidth={1.75} aria-hidden="true" />
      </span>
    </Link>
  );
}

// ---------------------------------------------------------------------------------------------
// Página

export function TransactionsPage() {
  useDocumentTitle('Lançamentos');
  const accounts = useQuery(accountsQuery);

  if (accounts.isError) {
    return (
      <>
        <PageHeader title="Lançamentos" />
        <SectionError
          error={accounts.error}
          onRetry={() => void accounts.refetch()}
          busy={accounts.isFetching}
        />
      </>
    );
  }
  if (accounts.isPending) {
    return (
      <>
        <PageHeader title="Lançamentos" />
        <div aria-busy="true" className={CARD}>
          <PlaceholderRows count={6} rowClass="h-10" />
        </div>
      </>
    );
  }
  if (isEmptyLedger(accounts.data.items)) {
    return (
      <>
        <PageHeader title="Lançamentos" />
        <NothingImported />
      </>
    );
  }
  return <TransactionsView accounts={accounts.data.items} />;
}

function TransactionsView({ accounts }: { accounts: Account[] }) {
  const search = route.useSearch();
  const desktop = useDesktop();
  const update = useSearchNavigate();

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
  const allTime = search.periodo === 'tudo' && !search.fatura;

  const filters: TransactionFilters = useMemo(() => {
    const base = {
      accountId: search.conta,
      q: search.q,
      kind: search.tipo,
      merchantId: search.entidade,
      ...(search.cat === 'sem'
        ? { uncategorized: 'true' }
        : search.cat
          ? { categoryId: search.cat }
          : {}),
    };
    if (search.fatura) return { ...base, invoiceId: search.fatura };
    if (allTime) return base;
    return { ...base, ...monthRange(month) };
  }, [
    search.conta,
    search.q,
    search.tipo,
    search.entidade,
    search.cat,
    search.fatura,
    allTime,
    month,
  ]);

  const tx = useInfiniteQuery(transactionsQuery(filters));
  const invoices = useQuery(invoicesQuery());

  const ctx: TransactionContext = useMemo(
    () => transactionContext(accounts, invoices.data ?? [], search.fatura !== undefined),
    [accounts, invoices.data, search.fatura],
  );

  const items = useMemo(() => tx.data?.pages.flatMap((p) => p.items) ?? [], [tx.data]);
  const hasFilters = hasActiveFilters(search);
  const clearFilters = () => update((s) => ({ mes: s.mes, fatura: s.fatura }));

  // "Mostrar mais": anuncia quantas linhas chegaram (o foco fica no botão).
  const [announcement, setAnnouncement] = useState('');
  const pageCount = tx.data?.pages.length ?? 0;
  const previousPages = useRef(pageCount);
  useEffect(() => {
    if (pageCount > previousPages.current && tx.data) {
      const added = tx.data.pages.at(-1)?.items.length ?? 0;
      setAnnouncement(`Mais ${added} ${added === 1 ? 'lançamento' : 'lançamentos'}`);
    }
    previousPages.current = pageCount;
  }, [pageCount, tx.data]);

  const scopeLabel = search.fatura
    ? 'desta fatura'
    : allTime
      ? 'de todo o período'
      : `de ${formatMonthInline(month)}`;

  let content: ReactNode;
  if (tx.isPending) {
    content = (
      <div aria-busy="true" className={CARD}>
        <PlaceholderRows count={6} rowClass="h-10" />
      </div>
    );
  } else if (tx.isError && !tx.data) {
    content = (
      <SectionError error={tx.error} onRetry={() => void tx.refetch()} busy={tx.isFetching} />
    );
  } else if (items.length === 0) {
    content = (
      <div className={`${CARD} flex flex-col items-start gap-1 p-5`}>
        {hasFilters ? (
          <>
            <p className="text-md">
              Nenhum lançamento com esses filtros{' '}
              {search.fatura
                ? 'nesta fatura'
                : allTime
                  ? 'em nenhum mês'
                  : `em ${monthName(Number(month.slice(5)))}`}
              .
            </p>
            <ClearFiltersButton onClear={clearFilters} />
          </>
        ) : search.fatura ? (
          <p className="text-md">Nenhum lançamento nesta fatura ainda.</p>
        ) : (
          <>
            <p className="text-md">Nenhum lançamento em {formatMonthInline(month)}.</p>
            {latestMonth !== month ? (
              <Link
                to="/lancamentos"
                search={(s) => ({ ...s, mes: latestMonth })}
                className={TEXT_LINK}
              >
                Ir para {formatMonthLong(latestMonth)}
              </Link>
            ) : null}
          </>
        )}
      </div>
    );
  } else {
    content = (
      <div
        aria-busy={tx.isPlaceholderData || undefined}
        className={tx.isPlaceholderData ? 'opacity-70' : undefined}
      >
        {desktop ? (
          <div className={`${CARD} overflow-clip`}>
            <TransactionTable items={items} ctx={ctx} caption={`Lançamentos ${scopeLabel}`} />
          </div>
        ) : (
          <TransactionDayCards items={items} ctx={ctx} />
        )}
        <div className="mt-4 flex justify-center">
          {tx.hasNextPage ? (
            <NeutralButton
              onClick={() => {
                if (!tx.isFetchingNextPage) void tx.fetchNextPage();
              }}
              busy={tx.isFetchingNextPage}
            >
              {tx.isFetchingNextPage ? 'Carregando…' : 'Mostrar mais'}
            </NeutralButton>
          ) : (
            <p className="text-sm text-muted-foreground">Fim dos lançamentos {scopeLabel}.</p>
          )}
        </div>
        {tx.isFetchNextPageError ? (
          <div className="mt-3">
            <SectionError
              error={tx.error}
              onRetry={() => void tx.fetchNextPage()}
              busy={tx.isFetchingNextPage}
            />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <>
      <PageHeader
        title="Lançamentos"
        actions={
          search.fatura ? (
            <InvoiceChip invoiceId={search.fatura} />
          ) : allTime ? (
            <AllTimeChip month={latestMonth} />
          ) : (
            <MonthPicker month={month} maxMonth={maxMonth} minMonth={minMonth} />
          )
        }
      />
      {desktop ? (
        <DesktopFilters search={search} accounts={accounts} onClear={clearFilters} />
      ) : (
        <MobileFilters search={search} accounts={accounts} />
      )}
      {content}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </>
  );
}
