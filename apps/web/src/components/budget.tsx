import { Link } from '@tanstack/react-router';
import type {
  BudgetStatus,
  BudgetStatusItem,
  BudgetStatusKind,
  CategoryColor,
} from '@yufin/contracts';
import { Percent, Store } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { formatMoney, formatMoneyNegativeOnly, monthNameOf, monthOf } from '../format.ts';
import { BudgetStatusBadge, budgetStatusLabel } from './badges.tsx';
import { CategoryDot, CategoryIcon } from './category.tsx';

// Metas do mês e "quanto ainda posso gastar" (design-system §5.14, docs/ux/telas/plano.md e
// visao-geral.md): barra de meta (`BudgetMeter`, com o segmento listrado das parcelas antigas) e
// linha de meta (`BudgetRow`), usadas no Plano e no card da Visão geral. Status, ritmo, disponível,
// por dia e parcelas vêm prontos da API (`budgets.status`); aqui só se escolhe o texto e a cor.

/** Mês corrente, fechado (anterior) ou futuro, pelo `today` da API. */
export type MonthState = 'current' | 'closed' | 'future';

export function monthStateOf(month: string, today: string): MonthState {
  const current = monthOf(today);
  if (month === current) return 'current';
  return month < current ? 'closed' : 'future';
}

/** Posição da marca do ritmo (0–1): só no mês corrente. */
export function paceOf(status: BudgetStatus, state: MonthState): number | null {
  if (state !== 'current' || status.daysInMonth <= 0) return null;
  return Math.min(1, Math.max(0, status.dayOfMonth / status.daysInMonth));
}

const metas = (n: number) => (n === 1 ? '1 meta' : `${n} metas`);
const estourou = (n: number) => `${n} ${n === 1 ? 'estourou' : 'estouraram'}`;

/**
 * Frase-resumo das metas (plano.md, "Frase-resumo"): os números vêm de `counts`.
 * - corrente: "1 estourou e 2 em atenção, de 8 metas" / "Todas as 8 metas no ritmo";
 * - fechado: "6 de 8 metas atingidas, 2 estouraram";
 * - futuro: "8 metas para novembro".
 */
export function budgetsSummary(status: BudgetStatus, state: MonthState): string {
  const { total, over, attention, achieved } = status.counts;
  if (state === 'future') return `${metas(total)} para ${monthNameOf(status.month)}`;
  if (state === 'closed') {
    const base = `${achieved} de ${metas(total)} ${achieved === 1 ? 'atingida' : 'atingidas'}`;
    return over > 0 ? `${base}, ${estourou(over)}` : base;
  }
  if (over === 0 && attention === 0) {
    return total === 1 ? 'A meta do mês está no ritmo' : `Todas as ${total} metas no ritmo`;
  }
  const parts = [
    over > 0 ? estourou(over) : null,
    attention > 0 ? `${attention} em atenção` : null,
  ];
  return `${parts.filter(Boolean).join(' e ')}, de ${metas(total)}`;
}

/** Parte do gasto em parcelas antigas. No mês futuro, todo gasto lançado é parcela (§5.14). */
function committedOf(item: BudgetStatusItem, state: MonthState): number {
  return state === 'future' ? item.spentCents : item.committedCents;
}

/** Alguma meta da lista mostra o segmento de parcelas (para a legenda). */
export function hasCommitted(items: BudgetStatusItem[], state: MonthState): boolean {
  return items.some((i) => committedOf(i, state) > 0);
}

/** Há pelo menos um teto de categoria (o "livre nos limites" só soma categorias). */
export function hasCategoryBudget(items: BudgetStatusItem[]): boolean {
  return items.some((i) => i.target.type === 'category');
}

// ---------------------------------------------------------------------------------------------
// Barra de meta

const METER_FILL: Record<BudgetStatusKind, string> = {
  ok: 'var(--meter-ok)',
  achieved: 'var(--meter-ok)',
  upcoming: 'var(--meter-ok)',
  attention: 'var(--meter-attention)',
  over: 'var(--meter-over)',
};

/** Meta de mês futuro ainda sem gasto: sem barra e sem "R$ 0,00 de R$ X" (só "teto R$ X"). */
function withoutMeter(item: BudgetStatusItem): boolean {
  return item.status === 'upcoming' && item.spentCents <= 0;
}

/**
 * Id único para `url(#…)` dentro do SVG: o `useId` do React traz caracteres (`:`, `«`) que não
 * servem em referência de fragmento, então só ficam `[A-Za-z0-9_-]`.
 */
function useSvgId(prefix: string): string {
  return `${prefix}-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
}

/** Listras a 45° na cor `card`, 2 px a cada 6 px (§5.14, "Segmento parcelas antigas"). */
function HatchPattern({ id }: { id: string }) {
  return (
    <pattern
      id={id}
      width="6"
      height="6"
      patternUnits="userSpaceOnUse"
      patternTransform="rotate(45)"
    >
      <rect x="0" y="0" width="2" height="6" fill="var(--card)" />
    </pattern>
  );
}

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);

/**
 * Geometria da barra (§5.14): T = preenchimento total (0–1, nunca além do trilho) e P = parte em
 * parcelas antigas (0–T). Teto zero: T = 1 se gastou algo (como o `usedRatio` da API).
 */
export function meterGeometry(
  item: BudgetStatusItem,
  state: MonthState,
): { total: number; committed: number } {
  const total = clamp(item.usedRatio, 0, 1);
  const cents = committedOf(item, state);
  const raw = item.limitCents > 0 ? cents / item.limitCents : cents > 0 ? 1 : 0;
  return { total, committed: clamp(raw, 0, total) };
}

/**
 * Barra de meta (§5.14): trilho = teto; preenchimento pela cor do status, nunca além do trilho;
 * parcelas antigas listradas no começo do preenchimento (recortadas pelo `clipPath` com a forma do
 * preenchimento) e fresta de 2 px na fronteira; marca do ritmo de hoje (`pace`, 0–1) com anel
 * `card`. `aria-hidden`: o texto da linha diz tudo. Tudo por atributo SVG (CSP `style-src 'self'`).
 */
export function BudgetMeter({
  item,
  state,
  pace,
}: {
  item: BudgetStatusItem;
  state: MonthState;
  pace: number | null;
}) {
  const uid = useSvgId('meter');
  // Mês futuro sem gasto lançado: sem barra (só o texto); a linha não reserva o vão.
  if (withoutMeter(item)) return null;
  const { total, committed } = meterGeometry(item, state);
  const fill = item.spentCents > 0 ? Math.max(total * 100, 0.6) : 0;
  const hatch = committed * 100;
  const hatchId = `${uid}-hatch`;
  const clipId = `${uid}-fill`;
  return (
    <svg aria-hidden="true" className="block h-4 w-full overflow-visible">
      {hatch > 0 ? (
        <defs>
          <HatchPattern id={hatchId} />
          <clipPath id={clipId}>
            <rect x="0" y="3" height="10" rx="4" width={`${fill}%`} />
          </clipPath>
        </defs>
      ) : null}
      <rect
        x="0"
        y="3"
        width="100%"
        height="10"
        rx="4"
        className="fill-muted group-hover/row:fill-border"
      />
      {fill > 0 ? (
        <rect x="0" y="3" height="10" rx="4" width={`${fill}%`} fill={METER_FILL[item.status]} />
      ) : null}
      {hatch > 0 ? (
        <rect
          x="0"
          y="3"
          height="10"
          width={`${hatch}%`}
          fill={`url(#${hatchId})`}
          clipPath={`url(#${clipId})`}
        />
      ) : null}
      {hatch > 0 && fill - hatch > 0.3 ? (
        // Fresta na fronteira parcelas | compras novas (a mesma dos marcos da Caixinha).
        <svg aria-hidden="true" x={`${hatch}%`} y="0" overflow="visible">
          <rect x="-1" y="3" width="2" height="10" fill="var(--card)" />
        </svg>
      ) : null}
      {pace !== null ? (
        <svg aria-hidden="true" x={`${pace * 100}%`} y="0" overflow="visible">
          <rect
            x="-1"
            y="0"
            width="2"
            height="16"
            fill="var(--foreground)"
            stroke="var(--card)"
            strokeWidth="2"
            paintOrder="stroke"
          />
        </svg>
      ) : null}
    </svg>
  );
}

/** Marca do ritmo na legenda ("┃ ritmo de hoje"): mesmo traço da barra. */
export function PaceMark() {
  return (
    <svg aria-hidden="true" width="2" height="12" className="inline-block shrink-0 align-[-1px]">
      <rect x="0" y="0" width="2" height="12" fill="var(--foreground)" />
    </svg>
  );
}

/**
 * Amostra da textura das parcelas: na legenda (16 × 10) e antes de "parcelas" no texto da linha
 * (12 × 8). Fundo neutro `muted-foreground`: quem significa "parcelas" é a textura, não a cor.
 */
export function HatchSwatch({ size = 'legend' }: { size?: 'legend' | 'inline' }) {
  const uid = useSvgId('swatch');
  const [w, h] = size === 'legend' ? [16, 10] : [12, 8];
  return (
    <svg
      aria-hidden="true"
      width={w}
      height={h}
      className={`inline-block shrink-0 ${size === 'legend' ? 'align-[-1px]' : 'align-[0px]'}`}
    >
      <defs>
        <HatchPattern id={uid} />
      </defs>
      <rect x="0" y="0" width={w} height={h} rx="2" fill="var(--muted-foreground)" />
      <rect x="0" y="0" width={w} height={h} rx="2" fill={`url(#${uid})`} />
    </svg>
  );
}

// ---------------------------------------------------------------------------------------------
// Textos da linha (§5.14, "Textos do destaque")

export interface Highlight {
  /** "pode gastar", "passou do teto", "sobraram". */
  label: string;
  cents: number;
  danger: boolean;
  /** Apoio sob o destaque: "≈ R$ 9,00/dia", "último dia do mês", "chegou ao teto", "no limite". */
  support: string | null;
  /** O mesmo apoio por extenso, para o `aria-label`. */
  supportSpoken: string | null;
}

export function highlightOf(item: BudgetStatusItem, state: MonthState): Highlight {
  const rest = item.remainingCents;
  const base = { cents: Math.abs(rest), danger: false, support: null, supportSpoken: null };
  if (rest < 0) return { ...base, label: 'passou do teto', danger: true };
  if (state === 'closed') {
    return rest === 0
      ? { ...base, label: 'sobraram', support: 'no limite', supportSpoken: 'no limite' }
      : { ...base, label: 'sobraram' };
  }
  if (state === 'future') return { ...base, label: 'pode gastar' };
  if (rest === 0) {
    return {
      ...base,
      label: 'pode gastar',
      support: 'chegou ao teto',
      supportSpoken: 'chegou ao teto',
    };
  }
  if (item.daysLeft === 1) {
    return {
      ...base,
      label: 'pode gastar',
      support: 'último dia do mês',
      supportSpoken: 'último dia do mês',
    };
  }
  if (item.perDayCents !== null) {
    return {
      ...base,
      label: 'pode gastar',
      support: `≈ ${formatMoney(item.perDayCents)}/dia`,
      supportSpoken: `cerca de ${formatMoney(item.perDayCents)} por dia`,
    };
  }
  return { ...base, label: 'pode gastar' };
}

/** Atenção por ritmo (abaixo de 80% do teto, mas gastando mais rápido que o mês). */
function aboveRhythm(item: BudgetStatusItem, state: MonthState): boolean {
  return state === 'current' && item.status === 'attention' && item.usedRatio < 0.8;
}

/** `aria-label` completo da linha (a barra é `aria-hidden`), começando pelo "pode gastar". */
export function budgetAriaLabel(
  item: BudgetStatusItem,
  state: MonthState,
  pace: number | null,
): string {
  const h = highlightOf(item, state);
  const limit = formatMoney(item.limitCents);
  let text = `${item.target.label}: ${h.label} ${formatMoney(h.cents)}`;
  if (h.supportSpoken) text += `, ${h.supportSpoken}`;
  text += `. ${budgetStatusLabel(item.status, item.remainingCents)}.`;
  if (state === 'future') {
    text +=
      item.spentCents > 0
        ? ` ${formatMoney(item.spentCents)} em parcelas já lançadas, de ${limit}.`
        : ` Teto ${limit}.`;
  } else {
    text += ` Já foi ${formatMoneyNegativeOnly(item.spentCents)} de ${limit}`;
    const committed = item.committedCents;
    const fresh = item.newSpentCents;
    if (committed > 0) {
      const c = formatMoney(committed);
      if (fresh > 0) {
        text += `: ${c} em parcelas de compras antigas e ${formatMoney(fresh)} em compras novas`;
      } else if (fresh === 0) {
        text += ', tudo em parcelas de compras antigas';
      } else {
        text += `: ${c} em parcelas de compras antigas, menos ${formatMoney(fresh)} de estornos`;
      }
    }
    text += '.';
  }
  if (pace !== null) text += ` Ritmo de hoje: ${formatMoney(item.expectedCents)}.`;
  return item.target.deleted ? text : `${text} Ver lançamentos`;
}

/** Valor em `foreground`/500 dentro de um texto `muted-foreground`. */
function Strong({ children }: { children: ReactNode }) {
  return <span className="font-medium text-foreground">{children}</span>;
}

/**
 * Primeira parte do "já foi": "já foi R$ 350,00 de R$ 400,00" (`withLimit`) ou "já foi R$ 350,00"
 * (layout `home`, que mostra o teto sob o nome). Mês futuro: "▨ R$ 170,00 em parcelas já lançadas".
 */
function spentBase(item: BudgetStatusItem, state: MonthState, withLimit: boolean): ReactNode {
  const limit = withLimit ? ` de ${formatMoney(item.limitCents)}` : '';
  if (state === 'future') {
    if (item.spentCents <= 0) return withLimit ? `teto ${formatMoney(item.limitCents)}` : null;
    return (
      <span>
        <HatchSwatch size="inline" /> <Strong>{formatMoney(item.spentCents)}</Strong> em parcelas já
        lançadas{limit}
      </span>
    );
  }
  return (
    <span className="whitespace-nowrap">
      já foi <Strong>{formatMoneyNegativeOnly(item.spentCents)}</Strong>
      {limit}
    </span>
  );
}

/**
 * Complementos do "já foi": parcelas × compras novas (com a amostra da textura) e "acima do ritmo
 * de hoje" (`short`: "acima do ritmo", na coluna estreita do layout `home`). Cada um é uma peça;
 * quem junta (com " · " ou em `flex-wrap`) é o layout.
 */
function spentExtras(item: BudgetStatusItem, state: MonthState, short = false): ReactNode[] {
  const extras: ReactNode[] = [];
  if (state !== 'future' && item.committedCents > 0) {
    const committed = formatMoney(item.committedCents);
    const fresh = item.newSpentCents;
    extras.push(
      <span key="parcelas">
        <span className="whitespace-nowrap">
          <HatchSwatch size="inline" /> {fresh === 0 ? 'tudo em parcelas' : `${committed} parcelas`}
        </span>
        {fresh > 0 ? (
          <span className="whitespace-nowrap"> + {formatMoney(fresh)} novas</span>
        ) : null}
        {fresh < 0 ? (
          <span className="whitespace-nowrap"> − {formatMoney(fresh)} de estornos</span>
        ) : null}
      </span>,
    );
  }
  if (aboveRhythm(item, state)) {
    extras.push(
      <span key="ritmo">
        {short ? 'acima do ritmo' : 'acima do ritmo de hoje'}{' '}
        <Strong>
          <span className="whitespace-nowrap">({formatMoney(item.expectedCents)})</span>
        </Strong>
      </span>,
    );
  }
  return extras;
}

/**
 * Peças em linha, separadas por " · " (Plano desktop, onde a linha é larga). O "·" fica colado ao
 * trecho seguinte (espaço inseparável): se a linha quebrar, ele desce junto e nunca fica pendurado.
 */
function joinDots(parts: ReactNode[]): ReactNode {
  return parts.map((part, i) => (
    <span key={i}>
      {i > 0 ? ' ·\u00a0' : null}
      {part}
    </span>
  ));
}

// ---------------------------------------------------------------------------------------------
// Linha de meta

/**
 * Identidade do alvo: categoria = ponto + ícone + nome (o desenho do chip, sem ser botão);
 * entidade = `Store` + apelido, sem ponto de cor (pareceria categoria).
 */
function TargetIdentity({ item, showParent }: { item: BudgetStatusItem; showParent: boolean }) {
  const { target } = item;
  let mark: ReactNode;
  if (target.type === 'merchant') {
    mark = (
      <Store
        size={16}
        strokeWidth={1.75}
        aria-hidden="true"
        className="shrink-0 text-muted-foreground"
      />
    );
  } else if (target.color === 'interest') {
    mark = (
      <Percent size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-interest" />
    );
  } else {
    mark = (
      <>
        <CategoryDot color={target.color ?? 'cat-neutral'} />
        <CategoryIcon icon={target.icon ?? 'Tag'} className="text-muted-foreground" />
      </>
    );
  }
  const title = target.parentLabel ? `${target.parentLabel} › ${target.label}` : target.label;
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      {mark}
      <span className="truncate text-md font-medium" title={title}>
        {showParent && target.parentLabel ? (
          <span className="font-normal text-muted-foreground">{target.parentLabel} › </span>
        ) : null}
        {target.label}
      </span>
      {target.deleted ? (
        <span className="shrink-0 text-xs text-muted-foreground">(removida)</span>
      ) : null}
    </span>
  );
}

/** Destaque: rótulo `text-sm` + valor grande na mesma linha de base ("pode gastar R$ 50,00"). */
function HighlightText({ h, size }: { h: Highlight; size: string }) {
  return (
    <span className="whitespace-nowrap tabular-nums">
      <span className={`text-sm ${h.danger ? 'text-danger' : 'text-muted-foreground'}`}>
        {h.label}{' '}
      </span>
      <span className={`${size} font-semibold ${h.danger ? 'text-danger' : 'text-foreground'}`}>
        {formatMoney(h.cents)}
      </span>
    </span>
  );
}

/**
 * Layouts da linha (§5.14):
 * - `wide` (Plano ≥ 1024): identidade · badge · destaque; barra · apoio; "já foi" na largura toda.
 *   Colunas fixas para badges, destaques e apoios se alinharem de uma linha para a outra;
 * - `home` (card da home ≥ 1024): grade de 4 colunas × 2 linhas (identidade/teto · barra/"já foi" ·
 *   badge · destaque/apoio);
 * - `stacked` (celular): identidade + badge; destaque; barra; apoio e "já foi"; parcelas. Com
 *   `card`, a linha é o card inteiro de cada limite na home (valor em `text-2xl`).
 */
export type BudgetRowLayout = 'wide' | 'home' | 'stacked';

export function BudgetRow({
  item,
  month,
  state,
  pace,
  layout,
  card = false,
}: {
  item: BudgetStatusItem;
  month: string;
  state: MonthState;
  pace: number | null;
  layout: BudgetRowLayout;
  /** `stacked` como card próprio (home no celular). */
  card?: boolean;
}) {
  const label = budgetAriaLabel(item, state, pace);
  const h = highlightOf(item, state);
  const extras = spentExtras(item, state, layout === 'home');
  const meter = <BudgetMeter item={item} state={state} pace={pace} />;

  let content: ReactNode;
  let box: string;
  if (layout === 'wide') {
    box = '-mx-2 flex min-h-[76px] flex-col justify-center gap-1 rounded-md px-2 py-2';
    content = (
      <>
        <span className="grid grid-cols-[minmax(0,1fr)_112px_200px] items-center gap-x-3">
          <TargetIdentity item={item} showParent />
          <span className="flex justify-end">
            <BudgetStatusBadge status={item.status} remainingCents={item.remainingCents} />
          </span>
          <span className="text-right">
            <HighlightText h={h} size="text-lg" />
          </span>
        </span>
        <span className="grid grid-cols-[minmax(0,1fr)_200px] items-center gap-x-3">
          {withoutMeter(item) ? <span /> : meter}
          <span className="text-right text-sm text-muted-foreground tabular-nums">{h.support}</span>
        </span>
        <span className="text-sm text-muted-foreground tabular-nums">
          {joinDots([spentBase(item, state, true), ...extras])}
        </span>
      </>
    );
  } else if (layout === 'home') {
    const base = spentBase(item, state, false);
    box =
      '-mx-2 grid min-h-14 grid-cols-[200px_minmax(0,1fr)_112px_200px] items-baseline gap-x-4 gap-y-1 rounded-md px-2 py-2';
    content = (
      <>
        <TargetIdentity item={item} showParent={false} />
        <span className="self-center">{meter}</span>
        <span className="flex justify-end self-center">
          <BudgetStatusBadge status={item.status} remainingCents={item.remainingCents} />
        </span>
        <span className="text-right">
          <HighlightText h={h} size="text-lg" />
        </span>
        <span className="text-sm text-muted-foreground tabular-nums">
          teto {formatMoney(item.limitCents)}
        </span>
        {/* Coluna estreita: as peças quebram em `flex-wrap`, sem "·" (nada fica pendurado). */}
        <span className="flex flex-wrap items-baseline gap-x-3 text-sm text-muted-foreground tabular-nums">
          {base}
          {extras}
        </span>
        <span />
        <span className="text-right text-sm text-muted-foreground tabular-nums">{h.support}</span>
      </>
    );
  } else {
    box = card
      ? 'flex min-h-[120px] flex-col gap-1.5 rounded-lg border border-border bg-card p-4'
      : '-mx-2 flex min-h-[112px] flex-col justify-center gap-1.5 rounded-md px-2 py-3';
    content = (
      <>
        <span className="flex items-center gap-3">
          <TargetIdentity item={item} showParent={false} />
          <span className="shrink-0">
            <BudgetStatusBadge status={item.status} remainingCents={item.remainingCents} />
          </span>
        </span>
        <HighlightText h={h} size={card ? 'text-2xl' : 'text-xl'} />
        {withoutMeter(item) ? null : meter}
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm tabular-nums">
          {h.support ? <span className="font-medium text-foreground">{h.support}</span> : null}
          <span className="text-muted-foreground">{spentBase(item, state, true)}</span>
        </span>
        {extras.length > 0 ? (
          <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
            {extras}
          </span>
        ) : null}
      </>
    );
  }

  const className = `group/row ${box}`;
  if (item.target.deleted) {
    // Alvo apagado: o filtro não teria o que mostrar, então a linha não é link.
    return <div className={className}>{content}</div>;
  }
  const search =
    item.target.type === 'category'
      ? { mes: month, cat: item.target.id }
      : { mes: month, entidade: item.target.id };
  return (
    <Link
      to="/lancamentos"
      search={search}
      aria-label={label}
      className={`${className} hover:bg-muted`}
    >
      {content}
    </Link>
  );
}

// ---------------------------------------------------------------------------------------------
// Sem limite

export interface UncappedRow {
  key: string;
  label: string;
  parentLabel: string | null;
  color: CategoryColor | null;
  icon: string | null;
  cents: number;
  /** `cat` do link de Lançamentos (id ou `sem`). */
  cat: string;
}

/**
 * "Sem limite" para exibição: `uncapped[]` (já decrescente) com "Sem categoria"
 * (`uncategorizedCents`) intercalado na posição do seu valor. Ordenação de exibição, não regra.
 */
export function uncappedRows(status: BudgetStatus): UncappedRow[] {
  const rows: UncappedRow[] = status.uncapped.map((u) => ({
    key: u.category.id,
    label: u.category.label,
    parentLabel: u.category.parentLabel,
    color: u.category.color,
    icon: u.category.icon,
    cents: u.cents,
    cat: u.category.id,
  }));
  if (status.uncategorizedCents > 0) {
    const at = rows.findIndex((r) => r.cents < status.uncategorizedCents);
    const row: UncappedRow = {
      key: 'sem',
      label: 'Sem categoria',
      parentLabel: null,
      color: null,
      icon: 'Tag',
      cents: status.uncategorizedCents,
      cat: 'sem',
    };
    rows.splice(at === -1 ? rows.length : at, 0, row);
  }
  return rows;
}

/** Ponto + ícone de um item de "Sem limite". */
export function UncappedMark({ row, icon = true }: { row: UncappedRow; icon?: boolean }) {
  return (
    <>
      <CategoryDot color={row.color && row.color !== 'interest' ? row.color : 'cat-neutral'} />
      {icon ? <CategoryIcon icon={row.icon ?? 'Tag'} className="text-muted-foreground" /> : null}
    </>
  );
}
