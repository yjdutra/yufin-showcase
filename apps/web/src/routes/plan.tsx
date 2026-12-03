import { useQuery } from '@tanstack/react-query';
import { getRouteApi, Link, useRouterState } from '@tanstack/react-router';
import type {
  Account,
  Budget,
  BudgetStatus,
  Plan,
  PlanHistoryMonth,
  SavingsGoalWithProgress,
  SavingsProgress,
} from '@yufin/contracts';
import {
  BadgeCheck,
  ChevronRight,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDot,
  Percent,
  PiggyBank,
} from 'lucide-react';
import { type MouseEvent, type ReactNode, useEffect } from 'react';
import {
  BudgetRow,
  budgetsSummary,
  HatchSwatch,
  hasCategoryBudget,
  hasCommitted,
  type MonthState,
  monthStateOf,
  PaceMark,
  paceOf,
  UncappedMark,
  uncappedRows,
} from '../components/budget.tsx';
import { ClaudeRequest } from '../components/empty-state.tsx';
import { MonthPicker } from '../components/month-picker.tsx';
import { PageHeader } from '../components/page-header.tsx';
import {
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
  daysBetween,
  defaultMonth,
  formatDayMonth,
  formatMoney,
  formatMoneyNegativeOnly,
  formatMonthInline,
  formatShortDate,
  formatSignedMoney,
  formatUpdatedAt,
  monthNameOf,
  monthOf,
  todayCivil,
} from '../format.ts';
import {
  accountsQuery,
  budgetsListQuery,
  budgetsStatusQuery,
  latestTransactionDate,
  planHistoryQuery,
  planQuery,
  savingsGoalsQuery,
} from '../queries.ts';

// Plano (docs/ux/telas/plano.md): "estou dentro do plano neste mês?". Só leitura: quem cria e
// ajusta plano, metas e Caixinha é o Claude, pelo chat; quando falta algo, a tela diz o que pedir.
// Status, ritmo, restante, média e previsão vêm prontos da API. Todo texto do plano (título,
// resumo, regras, fases, notas, rótulos de marco) é texto puro do Claude, renderizado como filho
// JSX (nunca HTML).

const route = getRouteApi('/_app/plano');

/** Pedido que o Yuri cola no Claude Code quando ainda não há plano. */
export const PLAN_REQUEST = 'monte meu plano';

/** Lançamento mais recente com 3 dias ou mais de atraso vira lembrete (metas com dados velhos). */
const STALE_LEDGER_DAYS = 3;
/** Saldo da Caixinha informado há mais de 35 dias vira lembrete. */
const STALE_SNAPSHOT_DAYS = 35;

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** `Outubro`, ou `Dezembro de 2025` fora do ano de hoje. */
function monthTitle(month: string, today: string): string {
  const name = capitalize(monthNameOf(month));
  return month.slice(0, 4) === today.slice(0, 4) ? name : `${name} de ${month.slice(0, 4)}`;
}

// ---------------------------------------------------------------------------------------------
// Cabeçalho

/**
 * Pílula da fase: `<a href="#fase-atual">` nativo não passa pelo roteador e deixaria o foco no
 * body. Rola até o card "Fase atual" e leva o foco ao título (`tabIndex=-1`).
 */
function goToCurrentPhase(event: MouseEvent<HTMLAnchorElement>) {
  const card = document.getElementById('fase-atual');
  const title = document.getElementById('fase-atual-titulo');
  if (!card || !title) return;
  event.preventDefault();
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  card.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  title.focus({ preventScroll: true });
}

function PlanHeader({ plan }: { plan: { data?: Plan | null; isPending: boolean } }) {
  let body: ReactNode = null;
  if (plan.isPending) {
    body = <Pending className="text-md" />;
  } else if (plan.data) {
    const p = plan.data;
    const current = p.phases.findIndex((ph) => ph.status === 'current');
    const phase = current >= 0 ? p.phases[current] : undefined;
    const phaseText = phase ? `Fase ${current + 1} de ${p.phases.length}: ${phase.title}` : '';
    body = (
      <>
        <p className="text-md font-medium break-words">{p.title}</p>
        {p.summary ? (
          <p className="max-w-[72ch] text-sm break-words whitespace-pre-line text-muted-foreground">
            {p.summary}
          </p>
        ) : null}
        <div className="flex min-w-0 flex-col items-start gap-x-4 sm:flex-row sm:flex-wrap sm:items-center">
          <p className="flex min-h-11 items-center text-sm text-muted-foreground tabular-nums">
            Atualizado {formatUpdatedAt(p.updatedAt)}
          </p>
          {phase ? (
            // biome-ignore lint/a11y/useValidAnchor: é navegação na página (funciona sem JS); o onClick só leva o foco junto.
            <a
              href="#fase-atual"
              onClick={goToCurrentPhase}
              aria-label={phaseText}
              title={phaseText}
              className="-my-1 inline-flex min-h-11 max-w-full items-center rounded-full"
            >
              <span className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full bg-muted px-3 text-sm font-medium hover:bg-border">
                <CircleDot
                  size={14}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  className="shrink-0 text-primary"
                />
                <span className="truncate">{phaseText}</span>
              </span>
            </a>
          ) : null}
        </div>
      </>
    );
  }
  return (
    <PageHeader title="Plano">
      <div className="flex flex-col gap-1">{body}</div>
    </PageHeader>
  );
}

// ---------------------------------------------------------------------------------------------
// Metas do mês

function SummaryLine({ status, state }: { status: BudgetStatus; state: MonthState }) {
  const { total, over, attention, achieved } = status.counts;
  let icon: ReactNode = null;
  if (state === 'current' && over === 0 && attention === 0) {
    icon = (
      <CircleCheck
        size={20}
        strokeWidth={1.75}
        aria-hidden="true"
        className="shrink-0 text-income"
      />
    );
  } else if (state === 'closed' && total > 0 && achieved === total) {
    icon = (
      <BadgeCheck
        size={20}
        strokeWidth={1.75}
        aria-hidden="true"
        className="shrink-0 text-income"
      />
    );
  }
  return (
    <p className="flex items-center gap-2 text-xl font-semibold tracking-tight">
      {icon}
      <span>{budgetsSummary(status, state)}</span>
    </p>
  );
}

/** Segunda linha da legenda: "▨ parcelas de compras antigas" (§5.14). */
function HatchLegend() {
  return (
    <p className="text-xs text-muted-foreground">
      <HatchSwatch /> parcelas de compras antigas
    </p>
  );
}

function Legend({
  status,
  state,
  accounts,
}: {
  status: BudgetStatus;
  state: MonthState;
  accounts: Account[];
}) {
  const hatch = hasCommitted(status.items, state) ? <HatchLegend /> : null;
  if (state === 'closed') {
    return (
      <>
        <p className="text-xs text-muted-foreground">Mês fechado</p>
        {hatch}
      </>
    );
  }
  if (state === 'future') {
    return (
      <>
        <p className="text-xs text-muted-foreground">
          O mês ainda não começou. Já aparecem as parcelas lançadas.
        </p>
        {hatch}
      </>
    );
  }
  const latest = latestTransactionDate(accounts, status.today);
  const stale = latest !== null && daysBetween(latest, status.today) >= STALE_LEDGER_DAYS;
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground tabular-nums">
        <span>
          Dia {status.dayOfMonth} de {status.daysInMonth}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true">·</span>
          <PaceMark />
          ritmo de hoje
        </span>
        {latest !== null ? (
          stale ? (
            <span className="inline-flex items-start gap-1.5 text-warning">
              <span aria-hidden="true" className="text-muted-foreground">
                ·
              </span>
              <CircleAlert
                size={14}
                strokeWidth={1.75}
                aria-hidden="true"
                className="mt-0.5 shrink-0"
              />
              <span>
                lançamentos só até {formatDayMonth(latest)}: mande os extratos novos para o Claude
                Code
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true">·</span>
              <span>lançamentos até {formatDayMonth(latest)}</span>
            </span>
          )
        ) : null}
      </p>
      {hatch}
    </>
  );
}

function BudgetGroup({
  title,
  aside,
  items,
  status,
  state,
  pace,
}: {
  title: string;
  /** À direita do `<h3>` (categorias: "livre R$ X"). */
  aside?: ReactNode;
  items: BudgetStatus['items'];
  status: BudgetStatus;
  state: MonthState;
  pace: number | null;
}) {
  const desktop = useDesktop();
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3">
        <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
        {aside}
      </div>
      <ul className={desktop ? 'flex flex-col' : 'flex flex-col divide-y divide-border'}>
        {items.map((item) => (
          <li key={item.budgetId}>
            <BudgetRow
              item={item}
              month={status.month}
              state={state}
              pace={pace}
              layout={desktop ? 'wide' : 'stacked'}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "livre R$ 1.000,00" (mês fechado: "sobrou R$ 320,00"), à direita do grupo de categorias. */
function FreeTotal({ status, state }: { status: BudgetStatus; state: MonthState }) {
  return (
    <span className="text-sm text-muted-foreground tabular-nums">
      {state === 'closed' ? 'sobrou' : 'livre'}{' '}
      <span className="font-semibold text-foreground">{formatMoney(status.freeTotalCents)}</span>
    </span>
  );
}

/**
 * "Sem limite" (Etapa 06, plano.md): gasto do mês em categorias sem teto, lista completa, com "Sem
 * categoria" intercalado pelo valor. Destino do "ver todas" da home (`#sem-limite`).
 */
function UncappedSection({ status, state }: { status: BudgetStatus; state: MonthState }) {
  const desktop = useDesktop();
  const rows = uncappedRows(status);
  if (state === 'future' && rows.length === 0) return null;
  const total = rows.reduce((sum, r) => sum + r.cents, 0);
  return (
    <div id="sem-limite" className="flex scroll-mt-20 flex-col">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3">
        <h3
          id="sem-limite-titulo"
          tabIndex={-1}
          className="text-sm font-medium text-muted-foreground scroll-mt-20"
        >
          Sem limite
        </h3>
        {rows.length > 0 ? (
          <span className="text-sm text-muted-foreground tabular-nums">
            <span className="font-medium text-foreground">{formatMoney(total)}</span> em{' '}
            {rows.length === 1 ? '1 categoria' : `${rows.length} categorias`}
          </span>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="py-1 text-sm text-muted-foreground">
          Nenhum gasto fora dos limites em {monthNameOf(status.month)}.
        </p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((row) => (
            <li key={row.key}>
              <Link
                to="/lancamentos"
                search={{ mes: status.month, cat: row.cat as 'sem' }}
                aria-label={`${row.label}: ${formatMoney(row.cents)} sem limite. Ver lançamentos`}
                className="-mx-2 grid min-h-11 grid-cols-[minmax(0,1fr)_120px] items-center gap-x-3 rounded-md px-2 hover:bg-muted"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <UncappedMark row={row} />
                  <span className="truncate text-sm font-medium">
                    {desktop && row.parentLabel ? (
                      <span className="font-normal text-muted-foreground">
                        {row.parentLabel} ›{' '}
                      </span>
                    ) : null}
                    {row.label}
                  </span>
                </span>
                <span className="text-right text-sm font-medium tabular-nums">
                  {formatMoney(row.cents)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Limites do seletor: até o maior entre o mês corrente e o maior `fromMonth`; volta até o menor. */
function pickerLimits(budgets: Budget[] | undefined, today: string) {
  const current = monthOf(today);
  const froms = (budgets ?? []).map((b) => b.fromMonth).sort();
  const last = froms.at(-1);
  return {
    maxMonth: last !== undefined && last > current ? last : current,
    minMonth: froms[0] ?? current,
  };
}

function BudgetsCard({
  month,
  accounts,
  budgets,
}: {
  month: string;
  accounts: Account[];
  budgets: Budget[] | undefined;
}) {
  const status = useQuery(budgetsStatusQuery(month));
  const hash = useRouterState({ select: (s) => s.location.hash });

  // Vindo do histórico (`#metas`, foco no h2) ou do "ver todas" da home (`#sem-limite`, foco no
  // h3 da lista, que só existe depois de a query chegar).
  const ready = status.data !== undefined;
  useEffect(() => {
    if (hash !== 'metas' && hash !== 'sem-limite') return;
    const title = document.getElementById(hash === 'metas' ? 'metas-titulo' : 'sem-limite-titulo');
    if (!title) return;
    title.focus({ preventScroll: true });
    title.scrollIntoView({ block: 'start' });
  }, [hash, month, ready]);

  const today = status.data?.today ?? todayCivil();
  const { maxMonth, minMonth } = pickerLimits(budgets, today);

  let body: ReactNode;
  if (status.isPending) {
    body = (
      <>
        <p className="text-xl font-semibold">
          <Pending />
        </p>
        <div className="flex flex-col gap-2 pt-2">
          {[0, 1, 2, 3].map((i) => (
            <Placeholder key={i} className="h-[76px]" />
          ))}
        </div>
      </>
    );
  } else if (status.isError && !status.data) {
    body = (
      <SectionError
        error={status.error}
        onRetry={() => void status.refetch()}
        busy={status.isFetching}
      />
    );
  } else {
    const data = status.data;
    const state = monthStateOf(data.month, data.today);
    if (data.items.length === 0) {
      const later = (budgets ?? [])
        .map((b) => b.fromMonth)
        .filter((m) => m > data.month)
        .sort()[0];
      body = (
        <div className="flex flex-col items-start gap-1">
          <p className="text-md">Nenhuma meta para {monthNameOf(data.month)}.</p>
          <p className="text-sm text-muted-foreground">
            Peça ao Claude, por exemplo: “mercado no máximo R$ 900 por mês”.
          </p>
          {later ? (
            <Link to="/plano" search={{ mes: later }} className={TEXT_LINK}>
              Ir para {formatMonthInline(later)}
            </Link>
          ) : null}
        </div>
      );
    } else {
      const pace = paceOf(data, state);
      body = (
        <>
          <div className="flex flex-col gap-1">
            <SummaryLine status={data} state={state} />
            <Legend status={data} state={state} accounts={accounts} />
          </div>
          <div className="flex flex-col gap-3">
            <BudgetGroup
              title="Por categoria"
              aside={
                hasCategoryBudget(data.items) ? <FreeTotal status={data} state={state} /> : null
              }
              items={data.items.filter((i) => i.target.type === 'category')}
              status={data}
              state={state}
              pace={pace}
            />
            <BudgetGroup
              title="Por entidade"
              items={data.items.filter((i) => i.target.type === 'merchant')}
              status={data}
              state={state}
              pace={pace}
            />
            <UncappedSection status={data} state={state} />
          </div>
        </>
      );
    }
  }

  return (
    <section
      id="metas"
      aria-labelledby="metas-titulo"
      aria-busy={status.isPlaceholderData || (status.isPending && status.isFetching) || undefined}
      className={`${CARD_PADDED} flex scroll-mt-20 flex-col gap-3`}
    >
      <div className="flex flex-col gap-1 lg:flex-row lg:items-center lg:justify-between lg:gap-3">
        <h2 id="metas-titulo" tabIndex={-1} className="scroll-mt-20 text-lg font-semibold">
          Metas do mês
        </h2>
        <div className="-ml-3 lg:-mr-3 lg:ml-0">
          <MonthPicker month={month} maxMonth={maxMonth} minMonth={minMonth} />
        </div>
      </div>
      {body}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Caixinha

interface Step {
  n: number;
  cents: number;
  label: string;
  /** Posição na barra (0–1). */
  pos: number;
  state: 'reached' | 'next' | 'future';
  /** Linha "Meta completa" acrescentada quando a meta não está entre os marcos. */
  isGoal: boolean;
}

/** Marcos em ordem crescente + a meta como último item quando ela não é um dos marcos. */
function stepsOf(item: SavingsGoalWithProgress, informed: boolean): Step[] {
  const { goal, progress } = item;
  const target = goal.targetCents;
  const base = [...goal.milestones]
    .sort((a, b) => a.cents - b.cents)
    .map((m) => ({ cents: m.cents, label: m.label, isGoal: m.cents === target }));
  if (!base.some((m) => m.cents === target)) {
    base.push({ cents: target, label: 'Meta completa', isGoal: true });
  }
  const reached = new Set(progress.reachedMilestones.map((m) => m.cents));
  let nextTaken = false;
  return base.map((m, i) => {
    let state: Step['state'] = 'future';
    if (informed) {
      if (reached.has(m.cents) || progress.reached || progress.balanceCents >= m.cents) {
        state = 'reached';
      } else if (!nextTaken && progress.next && progress.next.cents === m.cents) {
        state = 'next';
        nextTaken = true;
      }
    }
    return {
      n: i + 1,
      cents: m.cents,
      label: m.label,
      pos: target > 0 ? Math.min(1, m.cents / target) : 1,
      state,
      isGoal: m.isGoal,
    };
  });
}

/**
 * Linha de cada rótulo da barra: marcos a menos de 5% da meta do vizinho descem para a 2ª linha
 * (regra determinística, independe da largura). Conta em centavos inteiros: 5% exatos não colidem.
 */
function labelRows(steps: Step[], target: number): number[] {
  const lastInRow: (number | undefined)[] = [undefined, undefined];
  return steps.map((s) => {
    const fits = (row: number) => {
      const prev = lastInRow[row];
      return prev === undefined || (s.cents - prev) * 20 >= target;
    };
    const row = fits(0) ? 0 : 1;
    lastInRow[row] = s.cents;
    return row;
  });
}

const LABEL_FILL: Record<Step['state'], string> = {
  reached: 'fill-foreground font-medium',
  next: 'fill-foreground font-semibold',
  future: 'fill-muted-foreground font-medium',
};

/** Barra até a meta com os marcos (fresta `card` de 2 px) e os números sob cada marco. */
function SavingsBar({
  steps,
  progress,
  target,
}: {
  steps: Step[];
  progress: SavingsProgress;
  target: number;
}) {
  const ratio = target > 0 ? Math.min(1, Math.max(0, progress.balanceCents / target)) : 0;
  const rows = labelRows(steps, target);
  const twoRows = rows.includes(1);
  return (
    <div aria-hidden="true" className="flex flex-col gap-1">
      <svg aria-hidden="true" className="block h-3 w-full overflow-visible">
        <rect x="0" y="0" width="100%" height="12" rx="4" fill="var(--muted)" />
        {ratio > 0 ? (
          <rect
            x="0"
            y="0"
            height="12"
            rx="4"
            width={`${Math.max(ratio * 100, 0.6)}%`}
            fill="var(--chart-income)"
          />
        ) : null}
        {steps
          .filter((s) => s.pos < 1)
          .map((s) => (
            <svg key={s.n} aria-hidden="true" x={`${s.pos * 100}%`} y="0" overflow="visible">
              <rect x="-1" y="0" width="2" height="12" fill="var(--card)" />
            </svg>
          ))}
      </svg>
      <svg
        aria-hidden="true"
        className={`block w-full overflow-visible ${twoRows ? 'h-9' : 'h-5'}`}
      >
        {steps.map((s, i) => {
          const end = s.pos >= 1;
          const dy = (rows[i] ?? 0) * 16;
          return (
            <svg key={s.n} aria-hidden="true" x={`${s.pos * 100}%`} y={dy} overflow="visible">
              <text
                x="0"
                y="13"
                textAnchor={end ? 'end' : 'middle'}
                className={`text-xs tabular-nums ${LABEL_FILL[s.state]}`}
              >
                {s.n}
              </text>
              {s.state === 'next' ? (
                <rect x={end ? -8 : -4} y="16" width="8" height="2" fill="var(--foreground)" />
              ) : null}
            </svg>
          );
        })}
      </svg>
    </div>
  );
}

function StepIcon({ state }: { state: Step['state'] }) {
  if (state === 'reached') {
    return (
      <CircleCheck size={16} strokeWidth={1.75} aria-hidden="true" className="mt-0.5 text-income" />
    );
  }
  if (state === 'next') {
    return (
      <CircleDot size={16} strokeWidth={1.75} aria-hidden="true" className="mt-0.5 text-primary" />
    );
  }
  return (
    <Circle
      size={16}
      strokeWidth={1.75}
      aria-hidden="true"
      className="mt-0.5 text-muted-foreground"
    />
  );
}

function StepsList({ steps, progress }: { steps: Step[]; progress: SavingsProgress | null }) {
  return (
    <ol className="flex flex-col">
      {steps.map((s) => {
        const strong = s.state === 'next' ? 'font-semibold' : '';
        return (
          <li
            key={s.n}
            className="grid min-h-11 grid-cols-[16px_16px_104px_minmax(0,1fr)] items-start gap-x-2.5 py-2.5 text-sm"
          >
            <StepIcon state={s.state} />
            <span className="text-muted-foreground tabular-nums">{s.n}</span>
            <span className={`text-right tabular-nums ${strong}`}>{formatMoney(s.cents)}</span>
            <span className="flex min-w-0 flex-col gap-0.5 md:flex-row md:items-baseline md:justify-between md:gap-3">
              <span
                className={`break-words ${strong} ${s.state === 'future' ? 'text-muted-foreground' : ''}`}
              >
                {s.label}
                {s.state === 'reached' ? <span className="sr-only"> (atingido)</span> : null}
                {s.state === 'next' ? <span className="sr-only"> (próximo)</span> : null}
              </span>
              {s.state === 'next' && progress?.next ? (
                <span className="whitespace-nowrap tabular-nums">
                  faltam {formatMoney(progress.next.remainingCents)}
                </span>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** `next.etaMonth` (previsão do próximo marco) só existe quando o backend o envia. */
function nextEtaOf(progress: SavingsProgress): string | null {
  const next = progress.next as (SavingsProgress['next'] & { etaMonth?: unknown }) | null;
  const eta = next?.etaMonth;
  return typeof eta === 'string' ? eta : null;
}

function Forecast({
  item,
  steps,
  today,
}: {
  item: SavingsGoalWithProgress;
  steps: Step[];
  today: string;
}) {
  const { goal, progress } = item;
  const current = monthOf(today);
  const when = (m: string) => (m === current ? 'ainda este mês' : `em ${formatMonthInline(m)}`);
  const eta = progress.etaMonth;

  let forecast: string;
  if (eta === null) {
    forecast = 'Sem previsão: nada foi guardado nos últimos 3 meses.';
  } else {
    const avg = `Guardando ${formatMoney(progress.monthlyAverageCents)} por mês (média dos 3 últimos meses fechados)`;
    const nextStep = steps.find((s) => s.state === 'next' && !s.isGoal);
    const nextEta = nextStep ? nextEtaOf(progress) : null;
    forecast =
      nextStep && nextEta
        ? `${avg}, o marco ${nextStep.n} chega ${when(nextEta)}. A meta completa, ${when(eta)}.`
        : `${avg}, a meta completa chega ${when(eta)}.`;
  }

  let deadline: ReactNode = null;
  if (goal.targetDate) {
    const due = monthOf(goal.targetDate);
    deadline =
      eta !== null && eta > due ? (
        <p className="flex items-start gap-1.5 text-sm text-warning">
          <CircleAlert
            size={14}
            strokeWidth={1.75}
            aria-hidden="true"
            className="mt-[3px] shrink-0"
          />
          <span>No ritmo atual, a meta passa do prazo ({formatMonthInline(due)}).</span>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Prazo: {formatMonthInline(due)}.</p>
      );
  }
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-muted-foreground tabular-nums">{forecast}</p>
      {deadline}
    </div>
  );
}

function SnapshotFooter({ progress, today }: { progress: SavingsProgress; today: string }) {
  const snapshot = progress.snapshot;
  if (!snapshot) return null;
  const age = daysBetween(snapshot.date, today);
  const flows = progress.flowsSinceSnapshotCents;
  return (
    <div className="flex flex-col gap-0.5 border-t border-border pt-3 text-xs text-muted-foreground tabular-nums">
      {age > STALE_SNAPSHOT_DAYS ? (
        <p className="flex items-start gap-1.5 text-warning">
          <CircleAlert
            size={14}
            strokeWidth={1.75}
            aria-hidden="true"
            className="mt-0.5 shrink-0"
          />
          <span>Saldo informado há {age} dias. Diga ao Claude quanto tem na Caixinha.</span>
        </p>
      ) : (
        <p>
          Saldo informado em {formatShortDate(snapshot.date, today)}
          {flows > 0 ? `, mais ${formatMoney(flows)} guardados depois` : ''}
          {flows < 0 ? `, menos ${formatMoney(flows)} resgatados depois` : ''}.
        </p>
      )}
      <p>O rendimento entra quando você informa um saldo novo.</p>
    </div>
  );
}

function SavingsTitle({ id, name }: { id: string; name: string }) {
  return (
    <h2 id={id} className="flex items-center gap-2 text-lg font-semibold">
      <PiggyBank
        size={20}
        strokeWidth={1.75}
        aria-hidden="true"
        className="shrink-0 text-muted-foreground"
      />
      {name}
    </h2>
  );
}

function SavingsGoalCard({ item, today }: { item: SavingsGoalWithProgress; today: string }) {
  const { goal, progress } = item;
  const titleId = `caixinha-${goal.id}`;
  const informed = progress.snapshot !== null;
  const steps = stepsOf(item, informed);

  if (!informed) {
    // Sem saldo informado: o `balanceCents` seria só a soma dos fluxos. Nunca "R$ 0,00" no lugar
    // de "não sei" (§5.7): sem barra e sem saldo.
    return (
      <section aria-labelledby={titleId} className={`${CARD_PADDED} flex flex-col gap-3`}>
        <SavingsTitle id={titleId} name={goal.name} />
        <p className="text-md font-medium tabular-nums">Meta: {formatMoney(goal.targetCents)}</p>
        <StepsList steps={steps} progress={null} />
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <p className="text-base">Diga ao Claude quanto tem na Caixinha.</p>
          <p className="rounded-md bg-muted px-3.5 py-2.5 text-base font-medium">
            “minha Caixinha tem R$ 1.234,56”
          </p>
        </div>
      </section>
    );
  }

  const target = goal.targetCents;
  const pct = target > 0 ? Math.floor((Math.max(0, progress.balanceCents) * 100) / target) : 0;
  const next = progress.next;
  const nextStep = next ? steps.find((s) => s.cents === next.cents) : undefined;

  let nextLine: ReactNode = null;
  if (progress.reached) {
    nextLine = (
      <p className="flex items-center gap-2 text-md">
        <BadgeCheck
          size={20}
          strokeWidth={1.75}
          aria-hidden="true"
          className="shrink-0 text-income"
        />
        Reserva completa.
      </p>
    );
  } else if (next) {
    const value = (
      <strong className="font-semibold tabular-nums">{formatMoney(next.remainingCents)}</strong>
    );
    nextLine =
      !nextStep || nextStep.isGoal ? (
        <p className="text-md">Faltam {value} para a meta.</p>
      ) : (
        <p className="text-md break-words">
          Faltam {value} para o marco {nextStep.n}: {nextStep.label}.
        </p>
      );
  }

  return (
    <section aria-labelledby={titleId} className={`${CARD_PADDED} flex flex-col gap-3`}>
      <SavingsTitle id={titleId} name={goal.name} />
      <div className="flex flex-col gap-0.5 lg:flex-row lg:items-baseline lg:justify-between lg:gap-3">
        <p className="text-2xl font-semibold tracking-tight tabular-nums">
          {formatMoneyNegativeOnly(progress.balanceCents)}
        </p>
        <p className="text-sm text-muted-foreground tabular-nums">
          de {formatMoney(target)} · {pct}%
        </p>
      </div>
      <SavingsBar steps={steps} progress={progress} target={target} />
      <div className="flex flex-col gap-1">
        {nextLine}
        {progress.reached ? null : <Forecast item={item} steps={steps} today={today} />}
      </div>
      <StepsList steps={steps} progress={progress} />
      <SnapshotFooter progress={progress} today={today} />
    </section>
  );
}

function SavingsSection() {
  const savings = useQuery(savingsGoalsQuery);
  const titleId = 'caixinha-titulo';
  if (savings.isSuccess && savings.data.items.length > 0) {
    return (
      <>
        {savings.data.items.map((item) => (
          <SavingsGoalCard key={item.goal.id} item={item} today={savings.data.today} />
        ))}
      </>
    );
  }
  let body: ReactNode;
  if (savings.isPending) {
    body = <Placeholder className="h-[140px]" />;
  } else if (savings.isError) {
    body = (
      <SectionError
        error={savings.error}
        onRetry={() => void savings.refetch()}
        busy={savings.isFetching}
      />
    );
  } else {
    body = (
      <div className="flex flex-col gap-1">
        <p className="text-md">Nenhuma meta de guardar ainda.</p>
        <p className="text-sm text-muted-foreground">
          Peça ao Claude, por exemplo: “quero juntar R$ 8 mil na Caixinha”.
        </p>
      </div>
    );
  }
  return (
    <section
      aria-labelledby={titleId}
      aria-busy={savings.isPending || undefined}
      className={`${CARD_PADDED} flex flex-col gap-3`}
    >
      <SavingsTitle id={titleId} name="Caixinha" />
      {body}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Fase atual e regras (coluna lateral)

function PhaseCard({ plan }: { plan: Plan }) {
  const hash = useRouterState({ select: (s) => s.location.hash });
  // Pílula da fase (`#fase-atual`): o navegador rola até o card; o foco vai para o título dele.
  useEffect(() => {
    if (hash === 'fase-atual') {
      document.getElementById('fase-atual-titulo')?.focus({ preventScroll: true });
    }
  }, [hash]);
  const phases = plan.phases;
  const index = phases.findIndex((p) => p.status === 'current');
  const current = index >= 0 ? phases[index] : undefined;
  return (
    <section
      id="fase-atual"
      aria-labelledby="fase-atual-titulo"
      className={`${CARD_PADDED} flex scroll-mt-20 flex-col gap-3`}
    >
      <h2 id="fase-atual-titulo" tabIndex={-1} className="text-lg font-semibold">
        Fase atual
      </h2>
      {phases.length === 0 ? (
        <p className="text-sm text-muted-foreground">O plano ainda não tem fases.</p>
      ) : (
        <>
          {current ? (
            <div className="flex flex-col gap-1">
              <p className="text-sm text-muted-foreground tabular-nums">
                Fase {index + 1} de {phases.length}
              </p>
              <p className="text-lg font-semibold break-words">{current.title}</p>
              {current.description ? (
                <p className="text-sm break-words whitespace-pre-line">{current.description}</p>
              ) : null}
            </div>
          ) : null}
          <ol className={`flex flex-col ${current ? 'border-t border-border pt-3' : ''}`}>
            {phases.map((p, i) => (
              <li
                key={i}
                aria-current={p.status === 'current' ? 'step' : undefined}
                className="flex min-h-9 items-start gap-2.5 py-2 text-sm"
              >
                {p.status === 'done' ? (
                  <CircleCheck
                    size={16}
                    strokeWidth={1.75}
                    aria-hidden="true"
                    className="mt-0.5 shrink-0 text-income"
                  />
                ) : p.status === 'current' ? (
                  <CircleDot
                    size={16}
                    strokeWidth={1.75}
                    aria-hidden="true"
                    className="mt-0.5 shrink-0 text-primary"
                  />
                ) : (
                  <Circle
                    size={16}
                    strokeWidth={1.75}
                    aria-hidden="true"
                    className="mt-0.5 shrink-0 text-muted-foreground"
                  />
                )}
                <span
                  className={`break-words ${p.status === 'current' ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}
                >
                  {p.title}
                  {p.status === 'done' ? <span className="sr-only"> (concluída)</span> : null}
                  {p.status === 'next' ? <span className="sr-only"> (a seguir)</span> : null}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

function RulesCard({ plan }: { plan: Plan }) {
  const notes = plan.notes?.trim() ? plan.notes : null;
  if (plan.rules.length === 0 && !notes) return null;
  const hasRules = plan.rules.length > 0;
  return (
    <section aria-labelledby="regras-titulo" className={`${CARD_PADDED} flex flex-col gap-3`}>
      <CardTitle id="regras-titulo">{hasRules ? 'Regras' : 'Notas'}</CardTitle>
      {hasRules ? (
        <ol className="flex flex-col gap-2">
          {plan.rules.map((rule, i) => (
            <li key={i} className="grid grid-cols-[20px_minmax(0,1fr)] gap-x-1 text-sm">
              <span aria-hidden="true" className="font-medium text-muted-foreground tabular-nums">
                {i + 1}.
              </span>
              <span className="break-words whitespace-pre-line">{rule}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {notes ? (
        <div className={`flex flex-col gap-1 ${hasRules ? 'border-t border-border pt-3' : ''}`}>
          {hasRules ? <h3 className="text-sm font-medium text-muted-foreground">Notas</h3> : null}
          <p className="text-sm break-words whitespace-pre-line">{notes}</p>
        </div>
      ) : null}
    </section>
  );
}

/** Sem plano, mas com metas ou Caixinha: convite curto na coluna lateral. */
function PlanInviteCard() {
  return (
    <section aria-labelledby="plano-convite" className={`${CARD_PADDED} flex flex-col gap-3`}>
      <CardTitle id="plano-convite">Plano</CardTitle>
      <p className="text-sm">Peça ao Claude:</p>
      <ClaudeRequest text={PLAN_REQUEST} stacked />
    </section>
  );
}

function SideColumn({
  plan,
}: {
  plan: {
    data?: Plan | null;
    isPending: boolean;
    isError: boolean;
    error: unknown;
    isFetching: boolean;
    refetch: () => unknown;
  };
}) {
  if (plan.isPending) {
    return (
      <section aria-busy="true" className={`${CARD_PADDED} flex flex-col gap-3`}>
        <CardTitle>Fase atual</CardTitle>
        <Placeholder className="h-[160px]" />
      </section>
    );
  }
  if (plan.isError && plan.data === undefined) {
    return (
      <section aria-labelledby="fase-atual-titulo" className={`${CARD_PADDED} flex flex-col gap-3`}>
        <CardTitle id="fase-atual-titulo">Fase atual</CardTitle>
        <SectionError
          error={plan.error}
          onRetry={() => void plan.refetch()}
          busy={plan.isFetching}
        />
      </section>
    );
  }
  if (!plan.data) return <PlanInviteCard />;
  return (
    <>
      <PhaseCard plan={plan.data} />
      <RulesCard plan={plan.data} />
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Histórico

function SignedCell({ cents, zeroMuted }: { cents: number; zeroMuted?: boolean }) {
  const tone =
    cents > 0
      ? 'text-income'
      : cents === 0 && zeroMuted
        ? 'text-muted-foreground'
        : 'text-foreground';
  return <span className={`tabular-nums ${tone}`}>{formatSignedMoney(cents)}</span>;
}

function PixCost({ cents, max, bar }: { cents: number; max: number; bar: boolean }) {
  if (cents <= 0) {
    return (
      <span className="inline-flex items-center justify-end gap-2">
        <span className="text-muted-foreground tabular-nums">{formatMoney(0)}</span>
        {bar ? <span aria-hidden="true" className="inline-block w-16" /> : null}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center justify-end gap-2">
      <span className="inline-flex items-center gap-1 text-interest tabular-nums">
        <Percent size={14} strokeWidth={2} aria-hidden="true" className="shrink-0" />
        {formatMoney(cents)}
      </span>
      {bar ? (
        <svg aria-hidden="true" width="64" height="6" className="block shrink-0">
          <rect
            x="0"
            y="0"
            height="6"
            rx="2"
            width={`${Math.max((cents / max) * 100, 3)}%`}
            fill="var(--interest)"
          />
        </svg>
      ) : null}
    </span>
  );
}

function OverCount({ m, current }: { m: PlanHistoryMonth; current: boolean }) {
  if (m.budgets.total === 0) return <span className="text-muted-foreground">—</span>;
  if (m.budgets.over === 0) {
    return <span className="text-muted-foreground tabular-nums">0</span>;
  }
  return (
    <span className="inline-flex items-center justify-end gap-1 font-medium text-danger tabular-nums">
      <CircleAlert size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
      {m.budgets.over}
      {current ? <span className="sr-only"> até agora</span> : null}
    </span>
  );
}

function achievedText(m: PlanHistoryMonth, current: boolean): string {
  if (current || m.budgets.total === 0) return '—';
  return `${m.budgets.achieved} de ${m.budgets.total}`;
}

interface Totals {
  expenses: number;
  net: number;
  saved: number;
  pix: number;
}

function totalsOf(months: PlanHistoryMonth[]): Totals {
  return months.reduce(
    (t, m) => ({
      expenses: t.expenses + m.expensesCents,
      net: t.net + m.netCents,
      saved: t.saved + m.savedCents,
      pix: t.pix + m.pixCreditCostCents,
    }),
    { expenses: 0, net: 0, saved: 0, pix: 0 },
  );
}

const TH = 'h-10 px-3 text-xs font-medium text-muted-foreground';

function HistoryTable({
  rows,
  selected,
  today,
}: {
  rows: PlanHistoryMonth[];
  selected: string;
  today: string;
}) {
  const max = Math.max(1, ...rows.map((m) => m.pixCreditCostCents));
  const totals = totalsOf(rows);
  const current = monthOf(today);
  return (
    <table className="w-full border-collapse text-sm">
      <caption className="sr-only">
        Histórico do plano, do mês mais recente para o mais antigo. No mês em andamento, Estouradas
        conta as metas que já estouraram até agora.
      </caption>
      <thead>
        <tr className="border-b border-border">
          <th scope="col" className={`${TH} text-left`}>
            Mês
          </th>
          <th scope="col" className={`${TH} text-right`}>
            Gastos
          </th>
          <th scope="col" className={`${TH} text-right`}>
            Sobra
          </th>
          <th scope="col" className={`${TH} text-right`}>
            Guardado
          </th>
          <th scope="col" className={`${TH} text-right`}>
            Pix no crédito
          </th>
          <th scope="col" className={`${TH} text-right`}>
            Atingidas
          </th>
          <th scope="col" className={`${TH} text-right`}>
            Estouradas
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((m) => {
          const isCurrent = m.month === current;
          const isSelected = m.month === selected;
          return (
            <tr
              key={m.month}
              className={`h-12 border-b border-border ${isSelected ? 'bg-muted' : ''}`}
            >
              <th scope="row" className="px-3 text-left font-normal">
                <Link
                  to="/plano"
                  search={{ mes: m.month }}
                  hash="metas"
                  aria-current={isSelected ? 'true' : undefined}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-md hover:underline underline-offset-4 ${isSelected ? 'font-semibold' : 'font-medium'}`}
                >
                  {monthTitle(m.month, today)}
                  {isCurrent ? (
                    <span className="font-normal text-muted-foreground">(em andamento)</span>
                  ) : null}
                </Link>
              </th>
              <td className="px-3 text-right tabular-nums">{formatMoney(m.expensesCents)}</td>
              <td className="px-3 text-right">
                <SignedCell cents={m.netCents} />
              </td>
              <td className="px-3 text-right">
                <SignedCell cents={m.savedCents} zeroMuted />
              </td>
              <td className="px-3 text-right">
                <PixCost cents={m.pixCreditCostCents} max={max} bar />
              </td>
              <td
                className={`px-3 text-right tabular-nums ${achievedText(m, isCurrent) === '—' ? 'text-muted-foreground' : ''}`}
              >
                {achievedText(m, isCurrent)}
              </td>
              <td className="px-3 text-right">
                <OverCount m={m} current={isCurrent} />
              </td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr className="h-12 font-semibold">
          <th scope="row" className="px-3 text-left font-semibold">
            Total em {rows.length} {rows.length === 1 ? 'mês' : 'meses'}
          </th>
          <td className="px-3 text-right tabular-nums">{formatMoney(totals.expenses)}</td>
          <td className="px-3 text-right">
            <SignedCell cents={totals.net} />
          </td>
          <td className="px-3 text-right">
            <SignedCell cents={totals.saved} zeroMuted />
          </td>
          <td className="px-3 text-right">
            <PixCost cents={totals.pix} max={totals.pix} bar={false} />
            <span aria-hidden="true" className="inline-block w-[72px]" />
          </td>
          <td />
          <td />
        </tr>
      </tfoot>
    </table>
  );
}

function HistoryDl({
  m,
}: {
  m: Pick<PlanHistoryMonth, 'expensesCents' | 'netCents' | 'savedCents' | 'pixCreditCostCents'>;
}) {
  const row = 'flex items-center justify-between gap-3';
  return (
    <dl className="flex flex-col gap-0.5 text-sm">
      <div className={row}>
        <dt className="text-muted-foreground">Gastos</dt>
        <dd className="tabular-nums">{formatMoney(m.expensesCents)}</dd>
      </div>
      <div className={row}>
        <dt className="text-muted-foreground">Sobra</dt>
        <dd>
          <SignedCell cents={m.netCents} />
        </dd>
      </div>
      <div className={row}>
        <dt className="text-muted-foreground">Guardado</dt>
        <dd>
          <SignedCell cents={m.savedCents} zeroMuted />
        </dd>
      </div>
      <div className={row}>
        <dt className="inline-flex items-center gap-1 text-muted-foreground">
          <Percent
            size={14}
            strokeWidth={2}
            aria-hidden="true"
            className="shrink-0 text-interest"
          />
          Pix no crédito
        </dt>
        <dd
          className={`tabular-nums ${m.pixCreditCostCents > 0 ? 'text-interest' : 'text-muted-foreground'}`}
        >
          {formatMoney(m.pixCreditCostCents)}
        </dd>
      </div>
    </dl>
  );
}

function historyGoalsLine(m: PlanHistoryMonth, current: boolean): ReactNode {
  if (m.budgets.total === 0) return null;
  const over = m.budgets.over;
  const overText = over > 0 ? `${over} ${over === 1 ? 'estourou' : 'estouraram'}` : null;
  if (current) {
    return over > 0 ? (
      <p className="inline-flex items-center gap-1 text-sm">
        <CircleAlert
          size={14}
          strokeWidth={1.75}
          aria-hidden="true"
          className="shrink-0 text-danger"
        />
        <span>
          <span className="font-medium text-danger">{overText}</span> até agora
        </span>
      </p>
    ) : (
      <p className="text-sm text-muted-foreground">Nenhuma estourou até agora</p>
    );
  }
  const achieved = `${m.budgets.achieved} de ${m.budgets.total} atingidas`;
  return (
    <p className="inline-flex flex-wrap items-center gap-x-1 text-sm">
      {overText ? (
        <>
          <CircleAlert
            size={14}
            strokeWidth={1.75}
            aria-hidden="true"
            className="shrink-0 text-danger"
          />
          <span className="font-medium text-danger">{overText}</span>
          <span aria-hidden="true">·</span>
        </>
      ) : null}
      <span>{achieved}</span>
    </p>
  );
}

function HistoryCards({
  rows,
  selected,
  today,
}: {
  rows: PlanHistoryMonth[];
  selected: string;
  today: string;
}) {
  const current = monthOf(today);
  const totals = totalsOf(rows);
  return (
    <ul className="flex flex-col divide-y divide-border">
      {rows.map((m) => {
        const isCurrent = m.month === current;
        const isSelected = m.month === selected;
        return (
          <li key={m.month}>
            <Link
              to="/plano"
              search={{ mes: m.month }}
              hash="metas"
              aria-current={isSelected ? 'true' : undefined}
              className={`-mx-2 flex flex-col gap-2 rounded-md px-2 py-3 hover:bg-muted ${isSelected ? 'bg-muted' : ''}`}
            >
              <span className="flex min-h-6 items-center justify-between gap-3">
                <span className={`text-md ${isSelected ? 'font-semibold' : 'font-medium'}`}>
                  {monthTitle(m.month, today)}
                  {isCurrent ? (
                    <span className="font-normal text-muted-foreground"> · em andamento</span>
                  ) : null}
                </span>
                <ChevronRight
                  size={16}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  className="shrink-0 text-muted-foreground"
                />
              </span>
              <HistoryDl m={m} />
              {historyGoalsLine(m, isCurrent)}
            </Link>
          </li>
        );
      })}
      <li className="flex flex-col gap-2 py-3 font-semibold">
        <p className="text-md">
          Total em {rows.length} {rows.length === 1 ? 'mês' : 'meses'}
        </p>
        <HistoryDl
          m={{
            expensesCents: totals.expenses,
            netCents: totals.net,
            savedCents: totals.saved,
            pixCreditCostCents: totals.pix,
          }}
        />
      </li>
    </ul>
  );
}

function HistoryCard({ plan, selected }: { plan: Plan | null | undefined; selected: string }) {
  const history = useQuery(planHistoryQuery(6));
  const desktop = useDesktop();
  const today = todayCivil();

  let body: ReactNode;
  if (history.isPending) {
    body = (
      <div className="flex flex-col gap-2">
        {[0, 1, 2, 3, 4].map((i) => (
          <Placeholder key={i} className="h-10" />
        ))}
      </div>
    );
  } else if (history.isError) {
    body = (
      <SectionError
        error={history.error}
        onRetry={() => void history.refetch()}
        busy={history.isFetching}
      />
    );
  } else {
    // Antes do plano não há o que comparar: a janela começa no mês de `startedOn`.
    const start = plan ? monthOf(plan.startedOn) : null;
    const rows = history.data.filter((m) => start === null || m.month >= start).reverse();
    if (!rows.some((m) => m.closed)) {
      body = (
        <p className="text-sm text-muted-foreground">
          O histórico aparece quando o primeiro mês do plano fechar.
        </p>
      );
    } else if (desktop) {
      body = <HistoryTable rows={rows} selected={selected} today={today} />;
    } else {
      body = <HistoryCards rows={rows} selected={selected} today={today} />;
    }
  }

  return (
    <section
      aria-labelledby="historico-titulo"
      aria-busy={history.isPending || undefined}
      className={`${CARD_PADDED} flex flex-col gap-3 lg:col-span-12`}
    >
      <CardTitle id="historico-titulo">Histórico</CardTitle>
      {body}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Página

/** Sem plano, sem metas e sem meta de guardar: só o convite. */
function NoPlan() {
  return (
    <section
      aria-labelledby="sem-plano-titulo"
      className={`${CARD_PADDED} flex max-w-[560px] flex-col gap-4`}
    >
      <h2 id="sem-plano-titulo" className="text-xl font-semibold">
        Nenhum plano ainda
      </h2>
      <div className="flex flex-col gap-2">
        <p className="text-base">Peça ao Claude:</p>
        <ClaudeRequest text={PLAN_REQUEST} />
      </div>
      <p className="text-sm text-muted-foreground">
        Ele olha seus gastos e propõe metas por categoria, a meta da Caixinha com os marcos e as
        regras. Para mudar depois, é só conversar.
      </p>
    </section>
  );
}

export function PlanPage() {
  useDocumentTitle('Plano');
  const search = route.useSearch();
  const plan = useQuery(planQuery);
  const budgets = useQuery(budgetsListQuery);
  const savings = useQuery(savingsGoalsQuery);
  const accounts = useQuery(accountsQuery);

  const nothing =
    plan.data === null && budgets.data?.length === 0 && savings.data?.items.length === 0;
  if (nothing) {
    return (
      <>
        <PageHeader title="Plano" />
        <NoPlan />
      </>
    );
  }

  // Mês padrão sem `?mes` (shell.md): o corrente, a menos que não tenha lançamento.
  const items = accounts.data?.items ?? [];
  const month = search.mes ?? defaultMonth(items.map((a) => a.lastTransactionDate));

  return (
    <>
      <PlanHeader plan={plan} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-12 lg:items-start lg:gap-5">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-8 lg:gap-5">
          {accounts.isPending ? (
            <section aria-busy="true" className={`${CARD_PADDED} flex flex-col gap-3`}>
              <CardTitle>Metas do mês</CardTitle>
              <Placeholder className="h-[260px]" />
            </section>
          ) : (
            <BudgetsCard month={month} accounts={items} budgets={budgets.data} />
          )}
          <SavingsSection />
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-4 lg:gap-5">
          <SideColumn plan={plan} />
        </div>
        <HistoryCard plan={plan.data} selected={month} />
      </div>
    </>
  );
}
