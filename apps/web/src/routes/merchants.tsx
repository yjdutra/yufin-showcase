import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router';
import type { Account, Merchant, MerchantKind } from '@yufin/contracts';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, Pencil } from 'lucide-react';
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { NeutralButton } from '../components/button.tsx';
import { CategoryChip, useCategoryPicker } from '../components/category.tsx';
import { NothingImported } from '../components/empty-state.tsx';
import { PageHeader } from '../components/page-header.tsx';
import { SearchBox } from '../components/search-box.tsx';
import {
  CARD,
  PlaceholderRows,
  SectionError,
  TEXT_LINK,
  useDesktop,
  useDocumentTitle,
} from '../components/ui.tsx';
import {
  addMonths,
  formatCount,
  formatMonthInline,
  formatMonthLong,
  formatShortDate,
  formatSignedMoney,
  monthOf,
  monthRange,
  plural,
  todayCivil,
} from '../format.ts';
import { MERCHANT_KIND_LABEL, useUpdateMerchant } from '../mutations.tsx';
import { accountsQuery, isEmptyLedger, type MerchantFilters, merchantsQuery } from '../queries.ts';
import type { MerchantsSearch } from '../search.ts';

// Entidades (`/entidades`): estabelecimentos, pessoas e empresas com o apelido que aparece nos
// lançamentos e na Visão geral. Desktop: tabela densa com edição inline do apelido, chip da
// categoria padrão e tipo; celular: cards. Toda edição é otimista e o toast traz "Desfazer".
// Apelido e descrição original vêm do extrato (ou do Yuri): só texto, nunca HTML.

const route = getRouteApi('/_app/entidades');

type SortKey = 'total' | 'count' | 'last';
interface Sort {
  key: SortKey;
  dir: 'asc' | 'desc';
}

const KIND_OPTIONS: MerchantKind[] = ['business', 'person', 'government', 'unknown'];

function useMerchantsNavigate() {
  const navigate = useNavigate();
  return (update: (prev: MerchantsSearch) => MerchantsSearch, replace = false) =>
    void navigate({ to: '/entidades', search: update, replace });
}

/** Lançamentos da entidade no mesmo recorte (mês ou todo o período). */
function transactionsSearch(merchant: Merchant, month: string | undefined) {
  return month
    ? { entidade: merchant.id, mes: month }
    : { entidade: merchant.id, periodo: 'tudo' as const };
}

/** `dd/mm`, ou `dd/mm/aa` fora do ano corrente (coluna estreita "Última"). */
function formatLastDate(date: string): string {
  const short = formatShortDate(date);
  return short.length > 5 ? `${short.slice(0, 6)}${short.slice(8)}` : short;
}

function TotalAmount({ cents, className = '' }: { cents: number; className?: string }) {
  const tone = cents > 0 ? 'text-income' : cents === 0 ? 'text-muted-foreground' : '';
  return (
    <span className={`whitespace-nowrap tabular-nums ${tone} ${className}`}>
      {formatSignedMoney(cents)}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// Edição do apelido

function NameEditor({
  merchant,
  onDone,
  className = '',
}: {
  merchant: Merchant;
  onDone: () => void;
  className?: string;
}) {
  const update = useUpdateMerchant();
  const [text, setText] = useState(merchant.displayName);
  const inputRef = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  function commit() {
    if (done.current) return;
    done.current = true;
    const next = text.trim().slice(0, 80);
    if (next && next !== merchant.displayName) {
      update.mutate({ merchant, patch: { displayName: next } });
    }
    onDone();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      done.current = true;
      onDone();
    }
  }

  return (
    <input
      ref={inputRef}
      value={text}
      maxLength={80}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={onKeyDown}
      aria-label={`Apelido de ${merchant.displayName}`}
      enterKeyHint="done"
      className={`h-11 w-full rounded-md border border-primary bg-card px-3 text-base font-medium text-foreground ${className}`}
    />
  );
}

/** Apelido como botão (clique edita); a descrição original fica embaixo, em muted. */
function NameCell({ merchant }: { merchant: Merchant }) {
  const [editing, setEditing] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (wasEditing.current && !editing) buttonRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const original =
    merchant.sampleDescription &&
    merchant.sampleDescription.trim().toLowerCase() !== merchant.displayName.trim().toLowerCase()
      ? merchant.sampleDescription
      : null;

  return (
    <div className="flex min-w-0 flex-col">
      {editing ? (
        <NameEditor merchant={merchant} onDone={() => setEditing(false)} />
      ) : (
        <button
          ref={buttonRef}
          type="button"
          onClick={() => setEditing(true)}
          aria-label={`${merchant.displayName}. Editar apelido`}
          title="Editar apelido"
          className="group/name -mx-2 inline-flex min-h-11 max-w-full min-w-0 items-center gap-2 self-start rounded-md px-2 text-left hover:bg-muted"
        >
          <span className="truncate text-md font-medium">{merchant.displayName}</span>
          <Pencil
            size={14}
            strokeWidth={1.75}
            aria-hidden="true"
            className="shrink-0 text-muted-foreground opacity-0 group-hover/name:opacity-100 group-focus-visible/name:opacity-100"
          />
        </button>
      )}
      {/* Enquanto edita, a descrição original some: o campo de 44 px não cobre texto vizinho. */}
      {original && !editing ? (
        <span className="-mt-1.5 truncate text-xs text-muted-foreground" title={original}>
          {original}
        </span>
      ) : null}
    </div>
  );
}

function MerchantCategory({ merchant }: { merchant: Merchant }) {
  const picker = useCategoryPicker();
  const update = useUpdateMerchant();
  return (
    <CategoryChip
      category={merchant.category}
      busy={update.isPending}
      onOpen={(anchor) =>
        picker.open({
          anchor,
          currentId: merchant.category?.id ?? null,
          direction: merchant.totalCents > 0 ? 'in' : 'out',
          remember: null,
          onPick: (category) => {
            if ((category?.id ?? null) === (merchant.category?.id ?? null)) return;
            update.mutate({ merchant, patch: { category }, anchor });
          },
        })
      }
    />
  );
}

function KindSelect({ merchant }: { merchant: Merchant }) {
  const update = useUpdateMerchant();
  return (
    <div className="relative inline-flex">
      <select
        value={merchant.kind}
        onChange={(e) =>
          update.mutate({ merchant, patch: { kind: e.target.value as MerchantKind } })
        }
        aria-label={`Tipo de ${merchant.displayName}`}
        className="select-native h-11 rounded-md border border-transparent bg-transparent pr-8 pl-2 text-sm text-foreground hover:border-input"
      >
        {KIND_OPTIONS.map((k) => (
          <option key={k} value={k}>
            {MERCHANT_KIND_LABEL[k]}
          </option>
        ))}
      </select>
      <ChevronDown
        size={14}
        strokeWidth={1.75}
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Tabela (desktop)

function SortHeader({
  label,
  sortKey,
  sort,
  onSort,
  align = 'right',
}: {
  label: string;
  sortKey: SortKey;
  sort: Sort;
  onSort: (key: SortKey) => void;
  align?: 'left' | 'right';
}) {
  const active = sort.key === sortKey;
  const Icon = sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
      className={`th-cell px-1 font-medium ${align === 'right' ? 'text-right' : 'text-left'}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex min-h-11 items-center gap-0.5 rounded-md px-1 hover:text-foreground ${active ? 'text-foreground' : ''}`}
      >
        {label}
        <Icon
          size={12}
          strokeWidth={1.75}
          aria-hidden="true"
          className={active ? '' : 'opacity-0'}
        />
      </button>
    </th>
  );
}

/** O clique na linha (fora dos controles) abre os lançamentos; o chevron é o link acessível. */
function isControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('button, a, input, select, label') !== null;
}

function MerchantTable({
  items,
  sort,
  onSort,
  month,
}: {
  items: Merchant[];
  sort: Sort;
  onSort: (key: SortKey) => void;
  month: string | undefined;
}) {
  const navigate = useNavigate();
  return (
    <table className="w-full table-fixed border-collapse">
      <caption className="sr-only">
        Entidades {month ? `de ${formatMonthInline(month)}` : 'de todo o período'}
      </caption>
      <colgroup>
        <col />
        <col className="w-[224px]" />
        <col className="w-[120px]" />
        <col className="w-[136px]" />
        <col className="w-[72px]" />
        <col className="w-[80px]" />
        <col className="w-[48px]" />
      </colgroup>
      <thead className="sticky top-0 z-[1] bg-card">
        <tr className="h-10 text-left text-xs font-medium text-muted-foreground">
          <th scope="col" className="th-cell px-4 font-medium">
            Apelido
          </th>
          <th scope="col" className="th-cell px-3 font-medium">
            Categoria
          </th>
          <th scope="col" className="th-cell px-3 font-medium">
            Tipo
          </th>
          <SortHeader label="Total" sortKey="total" sort={sort} onSort={onSort} />
          <SortHeader label="Lançam." sortKey="count" sort={sort} onSort={onSort} />
          <SortHeader label="Última" sortKey="last" sort={sort} onSort={onSort} />
          <th scope="col" className="th-cell">
            <span className="sr-only">Abrir lançamentos</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {items.map((m) => (
          <tr
            key={m.id}
            onClick={(event: MouseEvent<HTMLTableRowElement>) => {
              if (isControl(event.target)) return;
              void navigate({ to: '/lancamentos', search: transactionsSearch(m, month) });
            }}
            className="h-[68px] cursor-pointer border-b border-border last:border-b-0 hover:bg-muted/50"
          >
            <td className="px-4 py-0 align-middle">
              <NameCell merchant={m} />
            </td>
            <td className="px-2 align-middle">
              <MerchantCategory merchant={m} />
            </td>
            <td className="px-1 align-middle">
              <KindSelect merchant={m} />
            </td>
            <td className="px-3 text-right align-middle text-md font-medium">
              <TotalAmount cents={m.totalCents} />
            </td>
            <td className="px-3 text-right align-middle text-sm tabular-nums">
              {formatCount(m.count)}
            </td>
            <td className="px-2 text-right align-middle text-sm text-muted-foreground tabular-nums">
              {m.lastDate ? formatLastDate(m.lastDate) : '—'}
            </td>
            <td className="pr-1 align-middle">
              <Link
                to="/lancamentos"
                search={transactionsSearch(m, month)}
                aria-label={`Ver lançamentos de ${m.displayName}`}
                className="inline-flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" />
              </Link>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// ---------------------------------------------------------------------------------------------
// Cards (celular)

function MerchantCard({ merchant, month }: { merchant: Merchant; month: string | undefined }) {
  const [editing, setEditing] = useState(false);
  const editRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (wasEditing.current && !editing) editRef.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  return (
    <li className="flex flex-col gap-0.5 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        {editing ? (
          <NameEditor merchant={merchant} onDone={() => setEditing(false)} />
        ) : (
          <Link
            to="/lancamentos"
            search={transactionsSearch(merchant, month)}
            className="-my-1 flex min-h-11 min-w-0 flex-1 items-center"
          >
            <span className="truncate text-md font-medium">{merchant.displayName}</span>
          </Link>
        )}
        {editing ? null : (
          <TotalAmount cents={merchant.totalCents} className="text-md font-medium" />
        )}
      </div>
      <div className="-my-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span className="flex max-w-[64%] min-w-0 shrink-0 items-center">
          <MerchantCategory merchant={merchant} />
        </span>
        <span aria-hidden="true">·</span>
        <span className="min-w-0 truncate tabular-nums">{formatCount(merchant.count)} lanç.</span>
        <button
          ref={editRef}
          type="button"
          onClick={() => setEditing(true)}
          aria-label={`Editar apelido de ${merchant.displayName}`}
          className="ml-auto inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <Pencil size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------------------------
// Página

function PeriodSelect({
  value,
  months,
  onChange,
  className = '',
}: {
  value: string | undefined;
  months: string[];
  onChange: (value: string | undefined) => void;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="sr-only">
        Período dos totais
      </label>
      <div className="relative">
        <select
          id={id}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value || undefined)}
          className={`select-native h-11 w-full rounded-md border bg-card pr-10 pl-3.5 text-base text-foreground ${value ? 'border-primary font-medium' : 'border-input'}`}
        >
          <option value="">Todo o período</option>
          {months.map((m) => (
            <option key={m} value={m}>
              {formatMonthLong(m)}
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

function UncategorizedToggle({ pressed, onToggle }: { pressed: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-md border px-3.5 text-base font-medium hover:bg-muted ${pressed ? 'border-primary bg-card text-foreground' : 'border-input bg-card text-foreground'}`}
    >
      <span
        aria-hidden="true"
        className={`inline-flex size-4 items-center justify-center rounded-[4px] border ${pressed ? 'border-primary bg-primary' : 'border-input'}`}
      >
        {pressed ? <Check size={12} strokeWidth={3} className="text-primary-foreground" /> : null}
      </span>
      Sem categoria
    </button>
  );
}

function periodMonths(accounts: Account[]): string[] {
  const today = todayCivil();
  const last = [
    monthOf(today),
    ...accounts
      .map((a) => a.lastTransactionDate)
      .filter((d): d is string => d !== null)
      .map(monthOf),
  ]
    .sort()
    .at(-1) as string;
  const first =
    accounts
      .map((a) => a.firstTransactionDate)
      .filter((d): d is string => d !== null)
      .map(monthOf)
      .sort()
      .at(0) ?? last;
  const list: string[] = [];
  for (let m = last; m >= first && list.length < 24; m = addMonths(m, -1)) list.push(m);
  return list;
}

function sortItems(items: Merchant[], sort: Sort): Merchant[] {
  // Padrão da API: |total| decrescente. As outras ordens valem para o que já carregou.
  if (sort.key === 'total' && sort.dir === 'desc') return items;
  const factor = sort.dir === 'asc' ? 1 : -1;
  const value = (m: Merchant): number | string =>
    sort.key === 'total'
      ? Math.abs(m.totalCents)
      : sort.key === 'count'
        ? m.count
        : (m.lastDate ?? '');
  return [...items].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    return va < vb ? -factor : va > vb ? factor : 0;
  });
}

export function MerchantsPage() {
  useDocumentTitle('Entidades');
  const accounts = useQuery(accountsQuery);

  if (accounts.isError) {
    return (
      <>
        <PageHeader title="Entidades" />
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
        <PageHeader title="Entidades" />
        <div aria-busy="true" className={CARD}>
          <PlaceholderRows count={6} rowClass="h-12" />
        </div>
      </>
    );
  }
  if (isEmptyLedger(accounts.data.items)) {
    return (
      <>
        <PageHeader title="Entidades" />
        <NothingImported />
      </>
    );
  }
  return <MerchantsView accounts={accounts.data.items} />;
}

function MerchantsView({ accounts }: { accounts: Account[] }) {
  const search = route.useSearch();
  const update = useMerchantsNavigate();
  const desktop = useDesktop();
  const [sort, setSort] = useState<Sort>({ key: 'total', dir: 'desc' });
  const months = useMemo(() => periodMonths(accounts), [accounts]);

  const filters: MerchantFilters = useMemo(
    () => ({
      q: search.q,
      ...(search.sem ? { uncategorized: 'true' } : {}),
      ...(search.mes ? monthRange(search.mes) : {}),
    }),
    [search.q, search.sem, search.mes],
  );
  const list = useInfiniteQuery(merchantsQuery(filters));
  const loaded = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  const items = useMemo(() => sortItems(loaded, sort), [loaded, sort]);
  const hasFilters = Boolean(search.q || search.sem);

  function onSort(key: SortKey) {
    setSort((s) =>
      s.key === key ? { key, dir: s.dir === 'desc' ? 'asc' : 'desc' } : { key, dir: 'desc' },
    );
  }

  const period = search.mes ? `em ${formatMonthInline(search.mes)}` : 'em todo o período';
  const periodSelect = (className: string) => (
    <PeriodSelect
      value={search.mes}
      months={months}
      onChange={(mes) => update((s) => ({ ...s, mes }))}
      className={className}
    />
  );

  let content: ReactNode;
  if (list.isPending) {
    content = (
      <div aria-busy="true" className={CARD}>
        <PlaceholderRows count={8} rowClass="h-12" />
      </div>
    );
  } else if (list.isError && !list.data) {
    content = (
      <SectionError error={list.error} onRetry={() => void list.refetch()} busy={list.isFetching} />
    );
  } else if (items.length === 0) {
    content = (
      <div className={`${CARD} flex flex-col items-start gap-1 p-5`}>
        <p className="text-md">
          {search.sem && !search.q
            ? `Nenhuma entidade sem categoria ${period}.`
            : `Nenhuma entidade com esses filtros ${period}.`}
        </p>
        {hasFilters ? (
          <button
            type="button"
            onClick={() => update((s) => ({ mes: s.mes }))}
            className={TEXT_LINK}
          >
            Limpar filtros
          </button>
        ) : null}
      </div>
    );
  } else {
    content = (
      <div
        aria-busy={list.isPlaceholderData || undefined}
        className={list.isPlaceholderData ? 'opacity-70' : undefined}
      >
        {desktop ? (
          <div className={`${CARD} overflow-clip`}>
            <MerchantTable items={items} sort={sort} onSort={onSort} month={search.mes} />
          </div>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-card">
            {items.map((m) => (
              <MerchantCard key={m.id} merchant={m} month={search.mes} />
            ))}
          </ul>
        )}
        <div className="mt-4 flex justify-center">
          {list.hasNextPage ? (
            <NeutralButton
              onClick={() => {
                if (!list.isFetchingNextPage) void list.fetchNextPage();
              }}
              busy={list.isFetchingNextPage}
            >
              {list.isFetchingNextPage ? 'Carregando…' : 'Mostrar mais'}
            </NeutralButton>
          ) : (
            <p className="text-sm text-muted-foreground tabular-nums">
              {plural(items.length, 'entidade', 'entidades')} {period}.
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Desktop: período à direita do h1. Celular: h1 → frase → período em largura total. */}
      <PageHeader title="Entidades" actions={desktop ? periodSelect('w-[220px]') : undefined}>
        <p className="text-sm text-muted-foreground">
          O apelido é o nome que aparece nos lançamentos e na Visão geral.
        </p>
        {desktop ? null : periodSelect('mt-2 w-full')}
      </PageHeader>
      <div className="flex flex-wrap items-center gap-3">
        <SearchBox
          value={search.q}
          onSearch={(q) => update((s) => ({ ...s, q }), true)}
          placeholder="Buscar"
          ariaLabel="Buscar entidade"
          className="min-w-0 flex-1 lg:w-[320px] lg:flex-none"
        />
        <UncategorizedToggle
          pressed={search.sem === true}
          onToggle={() => update((s) => ({ ...s, sem: s.sem ? undefined : true }))}
        />
      </div>
      {content}
    </>
  );
}
