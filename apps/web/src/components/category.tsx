import { useQuery } from '@tanstack/react-query';
import type { Category, CategoryColor, CategoryIcon as CategoryIconName } from '@yufin/contracts';
import {
  ArrowLeftRight,
  Banknote,
  Beer,
  Bike,
  Bone,
  BookOpen,
  Briefcase,
  Building2,
  Bus,
  Car,
  CarFront,
  CarTaxiFront,
  Check,
  ChevronDown,
  CircleEllipsis,
  CircleHelp,
  CirclePlus,
  Clapperboard,
  Cloud,
  Coins,
  CreditCard,
  Croissant,
  Droplet,
  Dumbbell,
  FileText,
  Flame,
  Fuel,
  Gamepad2,
  Gift,
  GraduationCap,
  Hammer,
  HandCoins,
  HeartHandshake,
  HeartPulse,
  House,
  KeyRound,
  Landmark,
  Laptop,
  Layers,
  type LucideIcon,
  Package,
  PartyPopper,
  PawPrint,
  Percent,
  PiggyBank,
  Pill,
  Plane,
  QrCode,
  Receipt,
  RotateCcw,
  School,
  Scissors,
  Search,
  Shield,
  ShieldPlus,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Sofa,
  Soup,
  Sparkles,
  SquareParking,
  Stethoscope,
  Tag,
  Ticket,
  Tv,
  Users,
  Utensils,
  UtensilsCrossed,
  Wallet,
  Wifi,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  type ToggleEvent,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type CategoryGroup, categoriesQuery, categoryTree } from '../queries.ts';

// Categoria na UI (design-system §2.4, §5.8). A cor vem como chave de token (`cat-*`) e vira classe
// por mapa estático (o Tailwind não enxerga `bg-${key}`); o ícone vem da lista fechada do contrato
// e vira import estático do Lucide (desconhecido → `Tag`). Cor nunca em texto: só no ponto.

const ICONS: Record<CategoryIconName, LucideIcon> = {
  ArrowLeftRight,
  Banknote,
  Beer,
  Bike,
  BookOpen,
  Bone,
  Briefcase,
  Building2,
  Bus,
  Car,
  CarFront,
  CarTaxiFront,
  CircleEllipsis,
  CircleHelp,
  CirclePlus,
  Clapperboard,
  Cloud,
  Coins,
  CreditCard,
  Croissant,
  Droplet,
  Dumbbell,
  FileText,
  Flame,
  Fuel,
  Gamepad2,
  Gift,
  GraduationCap,
  Hammer,
  HandCoins,
  HeartHandshake,
  HeartPulse,
  House,
  KeyRound,
  Landmark,
  Laptop,
  Layers,
  Package,
  PartyPopper,
  PawPrint,
  Percent,
  PiggyBank,
  Pill,
  Plane,
  QrCode,
  Receipt,
  RotateCcw,
  School,
  Scissors,
  Shield,
  ShieldPlus,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Sofa,
  Soup,
  Sparkles,
  SquareParking,
  Stethoscope,
  Tag,
  Ticket,
  Tv,
  Users,
  Utensils,
  UtensilsCrossed,
  Wallet,
  Wifi,
  Wrench,
  Zap,
};

const DOT_CLASS: Record<CategoryColor, string> = {
  'cat-1': 'bg-cat-1',
  'cat-2': 'bg-cat-2',
  'cat-3': 'bg-cat-3',
  'cat-4': 'bg-cat-4',
  'cat-5': 'bg-cat-5',
  'cat-6': 'bg-cat-6',
  'cat-neutral': 'bg-cat-neutral',
  interest: 'bg-interest',
};

/** Variável CSS do token (atributo `fill` de SVG). */
export const CATEGORY_FILL: Record<CategoryColor, string> = {
  'cat-1': 'var(--cat-1)',
  'cat-2': 'var(--cat-2)',
  'cat-3': 'var(--cat-3)',
  'cat-4': 'var(--cat-4)',
  'cat-5': 'var(--cat-5)',
  'cat-6': 'var(--cat-6)',
  'cat-neutral': 'var(--cat-neutral)',
  interest: 'var(--interest)',
};

/** O que a UI precisa de uma categoria (serve para `Category` e `CategoryRef`). */
export interface CategoryLike {
  id: string;
  name: string;
  color: CategoryColor;
  icon: CategoryIconName;
  parentName?: string | null;
}

export function iconFor(name: string): LucideIcon {
  return (ICONS as Record<string, LucideIcon>)[name] ?? Tag;
}

/** Encargos (juros, IOF) usam `interest` e o ícone `%` no lugar do ponto (§5.8). */
export function isInterest(category: Pick<CategoryLike, 'color'> | null | undefined): boolean {
  return category?.color === 'interest';
}

export function CategoryDot({
  color,
  className = '',
}: {
  color: CategoryColor;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block size-2.5 shrink-0 rounded-full ${DOT_CLASS[color]} ${className}`}
    />
  );
}

export function CategoryIcon({
  icon,
  size = 16,
  className = '',
}: {
  icon: string;
  size?: number;
  className?: string;
}) {
  const Icon = iconFor(icon);
  return (
    <Icon size={size} strokeWidth={1.75} aria-hidden="true" className={`shrink-0 ${className}`} />
  );
}

/** Ponto + ícone (ou `%` em encargos), na ordem do chip. */
export function CategoryMark({ category }: { category: CategoryLike }) {
  if (isInterest(category)) {
    return (
      <Percent size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-interest" />
    );
  }
  return (
    <>
      <CategoryDot color={category.color} />
      <CategoryIcon icon={category.icon} />
    </>
  );
}

function fullName(category: CategoryLike): string {
  return category.parentName ? `${category.parentName} › ${category.name}` : category.name;
}

/**
 * Chip de categoria (§5.8): `<button>` com altura visual 32 e alvo 44. Sem categoria: borda
 * tracejada e "Categorizar".
 */
export function CategoryChip({
  category,
  onOpen,
  busy = false,
  className = '',
}: {
  category: CategoryLike | null;
  onOpen: (anchor: HTMLButtonElement) => void;
  busy?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      data-category-chip=""
      onClick={(e) => onOpen(e.currentTarget)}
      aria-label={category ? `Categoria: ${category.name}. Trocar` : 'Sem categoria. Categorizar'}
      aria-haspopup="dialog"
      aria-busy={busy || undefined}
      title={category ? fullName(category) : undefined}
      className={`group/chip inline-flex min-h-11 max-w-full min-w-0 items-center rounded-full ${className}`}
    >
      {category ? (
        <span className="inline-flex h-8 max-w-[220px] min-w-0 items-center gap-1.5 rounded-full bg-muted pr-2 pl-2.5 text-sm font-medium text-foreground group-hover/chip:bg-border">
          <CategoryMark category={category} />
          <span className="truncate">{category.name}</span>
          <ChevronDown
            size={14}
            strokeWidth={1.75}
            aria-hidden="true"
            className="-ml-1 shrink-0 text-muted-foreground lg:ml-0"
          />
        </span>
      ) : (
        <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-dashed border-input bg-card px-2.5 text-sm font-medium text-muted-foreground group-hover/chip:border-primary group-hover/chip:text-foreground">
          <Tag size={16} strokeWidth={1.75} aria-hidden="true" />
          Categorizar
        </span>
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
// Popover de categoria: um só no DOM, compartilhado pelos chips da tela.

export interface CategoryPickRequest {
  anchor: HTMLElement;
  currentId: string | null;
  /** Lançamento de entrada: os grupos de receita vêm primeiro. */
  direction: 'in' | 'out';
  /** Mostra "Lembrar para os parecidos" (lançamento; não na própria entidade). */
  remember: { merchantName: string | null } | null;
  onPick: (category: Category | null, remember: boolean) => void;
}

interface PickerApi {
  open: (request: CategoryPickRequest) => void;
}

const PickerContext = createContext<PickerApi | null>(null);

export function useCategoryPicker(): PickerApi {
  const value = useContext(PickerContext);
  if (!value) throw new Error('useCategoryPicker fora do CategoryPickerProvider');
  return value;
}

/** Sem acento e sem caixa (busca do popover). */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function filterTree(tree: CategoryGroup[], query: string): CategoryGroup[] {
  const q = fold(query);
  if (!q) return tree;
  return tree
    .map(({ group, children }) => {
      if (fold(group.name).includes(q)) return { group, children };
      return { group, children: children.filter((c) => fold(c.name).includes(q)) };
    })
    .filter((g) => g.children.length > 0 || fold(g.group.name).includes(q));
}

const POPOVER_WIDTH = 320;
const GAP = 4;
const EDGE = 8;

/** Altura de uma opção (44) × 3 + padding da lista: o mínimo visível quando o espaço é curto. */
const MIN_LIST_HEIGHT = 3 * 44 + 8;

/**
 * Posiciona o popover (≥ 1024 px) sem nunca cobrir o chip (design-system §5.8): abaixo; sem espaço,
 * acima; se a altura inteira não cabe em nenhum lado, abre do lado com mais espaço e a lista
 * encolhe (mínimo 3 opções). Na abertura (`allowScroll`), se nem o mínimo cabe, o chip rola para
 * o centro antes; ao reposicionar durante a rolagem do Yuri, nunca rola a página.
 */
function placePopover(popover: HTMLElement, anchor: HTMLElement, allowScroll = false) {
  popover.style.removeProperty('max-height');
  if (!window.matchMedia('(min-width: 1024px)').matches) {
    // Folha inferior: a posição vem do CSS.
    popover.style.removeProperty('top');
    popover.style.removeProperty('left');
    return;
  }
  const natural = popover.offsetHeight;
  const list = popover.querySelector<HTMLElement>('.category-popover-list');
  const chrome = natural - (list?.offsetHeight ?? 0);
  const minHeight = Math.min(natural, chrome + MIN_LIST_HEIGHT);

  let rect = anchor.getBoundingClientRect();
  const spaces = () => ({
    below: window.innerHeight - rect.bottom - GAP - EDGE,
    above: rect.top - GAP - EDGE,
  });
  let { below, above } = spaces();
  if (allowScroll && Math.max(below, above) < minHeight) {
    anchor.scrollIntoView({ block: 'center' });
    rect = anchor.getBoundingClientRect();
    ({ below, above } = spaces());
  }

  let top: number;
  if (natural <= below) top = rect.bottom + GAP;
  else if (natural <= above) top = rect.top - GAP - natural;
  else if (below >= above) {
    popover.style.maxHeight = `${Math.floor(Math.max(below, 0))}px`;
    top = rect.bottom + GAP;
  } else {
    const height = Math.floor(Math.max(above, 0));
    popover.style.maxHeight = `${height}px`;
    top = rect.top - GAP - height;
  }
  const left = Math.min(Math.max(rect.left, EDGE), window.innerWidth - POPOVER_WIDTH - EDGE);
  // CSSOM (`element.style`), permitido pela CSP.
  popover.style.top = `${Math.round(top)}px`;
  popover.style.left = `${Math.round(left)}px`;
}

export function CategoryPickerProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<CategoryPickRequest | null>(null);
  const [openCount, setOpenCount] = useState(0);
  const popoverRef = useRef<HTMLDivElement>(null);

  const open = useCallback((next: CategoryPickRequest) => {
    setRequest(next);
    setOpenCount((n) => n + 1);
  }, []);

  const api = useMemo(() => ({ open }), [open]);

  return (
    <PickerContext.Provider value={api}>
      {children}
      <CategoryPopover
        popoverRef={popoverRef}
        request={request}
        openCount={openCount}
        onClosed={() => setRequest(null)}
      />
    </PickerContext.Provider>
  );
}

interface Option {
  category: Category | null;
  label: string;
}

function CategoryPopover({
  popoverRef,
  request,
  openCount,
  onClosed,
}: {
  popoverRef: React.RefObject<HTMLDivElement | null>;
  request: CategoryPickRequest | null;
  openCount: number;
  onClosed: () => void;
}) {
  const titleId = useId();
  const helpId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState('');
  const [remember, setRemember] = useState(true);
  const [active, setActive] = useState(0);
  const categories = useQuery({ ...categoriesQuery, enabled: request !== null });

  // Abre a cada pedido (mesmo que o anterior ainda esteja aberto noutro chip).
  useLayoutEffect(() => {
    const popover = popoverRef.current;
    if (!popover || !request) return;
    setQuery('');
    // Com entidade, "Lembrar" vem marcado (vira a categoria da entidade); sem entidade criaria uma
    // regra pela descrição, genérica demais para vir por padrão (design-system §5.8).
    setRemember(Boolean(request.remember?.merchantName));
    setActive(0);
    if (!popover.matches(':popover-open')) popover.showPopover();
    placePopover(popover, request.anchor, true);
    searchRef.current?.focus();
  }, [openCount]);

  // Reposiciona com rolagem e redimensionamento enquanto aberto.
  useEffect(() => {
    if (!request) return;
    const popover = popoverRef.current;
    const reposition = () => popover && placePopover(popover, request.anchor);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => {
      window.removeEventListener('resize', reposition);
      window.removeEventListener('scroll', reposition, true);
    };
  }, [request, popoverRef]);

  const tree = useMemo(() => {
    const base = categoryTree(categories.data ?? [], { assignable: true });
    if (request?.direction !== 'in') return base;
    // Entrada: receitas primeiro (a ordem da API dentro de cada natureza fica).
    return [
      ...base.filter((g) => g.group.kind === 'income'),
      ...base.filter((g) => g.group.kind !== 'income'),
    ];
  }, [categories.data, request?.direction]);

  const visible = useMemo(() => filterTree(tree, query), [tree, query]);

  // Opções na ordem da tela: grupo sem filhas é opção; com filhas, só as filhas.
  const options: Option[] = useMemo(() => {
    const list: Option[] = [];
    for (const { group, children } of visible) {
      if (children.length === 0) list.push({ category: group, label: group.name });
      for (const child of children) list.push({ category: child, label: child.name });
    }
    if (request?.currentId && !query) list.push({ category: null, label: 'Tirar a categoria' });
    return list;
  }, [visible, request?.currentId, query]);

  useEffect(() => setActive(0), [query]);

  // A lista muda de altura (categorias chegando, busca filtrando; `options.length` é o gatilho):
  // reposiciona sem rolar a página.
  useLayoutEffect(() => {
    const popover = popoverRef.current;
    if (!request || !popover?.matches(':popover-open')) return;
    placePopover(popover, request.anchor);
  }, [options.length, request, popoverRef]);

  function close() {
    popoverRef.current?.hidePopover();
  }

  function pick(option: Option) {
    const current = request;
    close();
    current?.onPick(option.category, remember);
  }

  function onToggle(event: ToggleEvent<HTMLDivElement>) {
    if (event.newState !== 'closed') return;
    const anchor = request?.anchor;
    const focused = document.activeElement;
    if (
      anchor?.isConnected &&
      (!focused || focused === document.body || popoverRef.current?.contains(focused))
    ) {
      anchor.focus();
    }
    onClosed();
  }

  function focusOption(index: number) {
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-option]');
    if (!buttons || buttons.length === 0) return;
    const clamped = Math.max(0, Math.min(index, buttons.length - 1));
    setActive(clamped);
    buttons[clamped]?.focus();
    buttons[clamped]?.scrollIntoView({ block: 'nearest' });
  }

  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusOption(0);
    } else if (event.key === 'Enter' && options[0]) {
      event.preventDefault();
      pick(options[0]);
    }
  }

  function onListKey(event: KeyboardEvent<HTMLUListElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusOption(active + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (active === 0) searchRef.current?.focus();
      else focusOption(active - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusOption(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusOption(options.length - 1);
    }
  }

  let index = -1;
  const optionButton = (option: Option) => {
    index += 1;
    const i = index;
    const selected = option.category !== null && option.category.id === request?.currentId;
    return (
      <li key={option.category?.id ?? 'none'}>
        <button
          type="button"
          data-option=""
          tabIndex={i === active ? 0 : -1}
          onClick={() => pick(option)}
          onFocus={() => setActive(i)}
          className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 text-left text-md hover:bg-muted"
        >
          {option.category ? (
            <CategoryMark category={option.category} />
          ) : (
            <Tag
              size={16}
              strokeWidth={1.75}
              aria-hidden="true"
              className="text-muted-foreground"
            />
          )}
          <span
            className={`min-w-0 flex-1 truncate ${option.category ? '' : 'text-muted-foreground'}`}
          >
            {option.label}
          </span>
          {selected ? (
            <>
              <Check
                size={16}
                strokeWidth={2}
                aria-hidden="true"
                className="shrink-0 text-primary"
              />
              <span className="sr-only">(atual)</span>
            </>
          ) : null}
        </button>
      </li>
    );
  };

  return (
    <div
      ref={popoverRef}
      popover="auto"
      role="dialog"
      aria-labelledby={titleId}
      onToggle={onToggle}
      className="category-popover flex-col border border-border bg-popover text-popover-foreground shadow-popover"
    >
      <h2 id={titleId} className="sr-only">
        Escolher categoria
      </h2>
      <div className="relative shrink-0 border-b border-border p-2">
        <Search
          size={16}
          strokeWidth={1.75}
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-5 -translate-y-1/2 text-muted-foreground"
        />
        <input
          ref={searchRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onSearchKey}
          placeholder="Buscar categoria"
          aria-label="Buscar categoria"
          enterKeyHint="go"
          className="h-11 w-full rounded-md border border-input bg-card pr-3 pl-9 text-base text-foreground placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
      </div>
      <div className="category-popover-list min-h-0 flex-1 overflow-y-auto p-1">
        {categories.isPending ? (
          <p className="px-3 py-3 text-sm text-muted-foreground">Carregando categorias…</p>
        ) : categories.isError ? (
          <p className="px-3 py-3 text-sm text-muted-foreground">
            Não deu para carregar as categorias. Feche e tente de novo.
          </p>
        ) : options.length === 0 ? (
          <p className="px-3 py-3 text-sm text-muted-foreground">
            Nenhuma categoria com “{query}”.
          </p>
        ) : (
          <ul ref={listRef} aria-label="Categorias" onKeyDown={onListKey} className="flex flex-col">
            {visible.map(({ group, children }) =>
              children.length === 0 ? (
                optionButton({ category: group, label: group.name })
              ) : (
                <li key={group.id}>
                  <p className="flex h-7 items-end px-3 pb-1 text-xs font-medium text-muted-foreground">
                    {group.name}
                  </p>
                  <ul>
                    {children.map((child) => optionButton({ category: child, label: child.name }))}
                  </ul>
                </li>
              ),
            )}
            {request?.currentId && !query ? (
              <li className="mt-1 border-t border-border pt-1">
                <ul>{optionButton({ category: null, label: 'Tirar a categoria' })}</ul>
              </li>
            ) : null}
          </ul>
        )}
      </div>
      {request?.remember ? (
        <label className="flex min-h-11 shrink-0 cursor-pointer items-start gap-3 border-t border-border px-4 py-2.5">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            aria-describedby={helpId}
            className="mt-0.5 size-5 shrink-0 accent-primary"
          />
          <span className="flex flex-col">
            <span className="text-sm font-medium">Lembrar para os parecidos</span>
            <span id={helpId} className="text-xs text-muted-foreground">
              {request.remember.merchantName
                ? `Vale para todos os lançamentos de ${request.remember.merchantName}.`
                : 'Vale para os lançamentos com a mesma descrição.'}
            </span>
          </span>
        </label>
      ) : null}
    </div>
  );
}
