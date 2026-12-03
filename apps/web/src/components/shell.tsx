import { useQueryClient } from '@tanstack/react-query';
import {
  type ErrorComponentProps,
  Link,
  Outlet,
  useRouter,
  useRouterState,
} from '@tanstack/react-router';
import { CreditCard, LayoutDashboard, type LucideIcon, Rows3, Store, Target } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { NETWORK_ERROR_MESSAGE, SERVER_ERROR_MESSAGE } from '../api-errors.ts';
import { sessionQueryKey } from '../auth.ts';
import { monthFromSearch } from '../search.ts';
import { AccountMenu } from './account-menu.tsx';
import { Brand, BrandMark } from './brand.tsx';
import { NeutralButton } from './button.tsx';
import { CategoryPickerProvider } from './category.tsx';
import { Notice } from './notice.tsx';
import { ToastProvider } from './toast.tsx';
import { useDesktop } from './ui.tsx';

// Shell autenticado, splash e erro de boot (docs/ux/telas/shell.md, Etapa 03): sidebar fixa de
// 232 px a partir de 1024 px; abaixo, header de 56 px + barra inferior de 64 px. O conteúdo é o
// mesmo; só muda o arranjo. A navegação preserva `?mes` entre Visão geral, Lançamentos e Plano.
// Etapa 04 (shell.md, "Navegação na Etapa 04"): sidebar com 5 itens; barra inferior com 4 abas
// (Entidades vai para o menu do header).

/** Margens do header simples (erro de boot) e do header do celular: 16/24 px. */
const HEADER_COLUMN = 'mx-auto w-full px-4 md:px-6';

/** Atalho de teclado para o conteúdo (primeiro foco da página). */
function SkipLink() {
  return (
    <a
      href="#conteudo"
      className="sr-only rounded-md bg-primary text-primary-foreground focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:px-4 focus:py-3"
    >
      Pular para o conteúdo
    </a>
  );
}

export type Section = 'overview' | 'transactions' | 'invoices' | 'plan' | 'merchants';

interface NavItem {
  section: Section;
  label: string;
  Icon: LucideIcon;
}

const NAV: NavItem[] = [
  { section: 'overview', label: 'Visão geral', Icon: LayoutDashboard },
  { section: 'transactions', label: 'Lançamentos', Icon: Rows3 },
  { section: 'invoices', label: 'Faturas', Icon: CreditCard },
  { section: 'plan', label: 'Plano', Icon: Target },
  { section: 'merchants', label: 'Entidades', Icon: Store },
];

/** Barra inferior (< 1024 px): as 4 primeiras; Entidades fica no menu do header. */
const BOTTOM_NAV = NAV.filter((item) => item.section !== 'merchants');

export function sectionOf(pathname: string): Section | null {
  if (pathname === '/') return 'overview';
  if (pathname === '/lancamentos' || pathname.startsWith('/lancamentos/')) return 'transactions';
  if (pathname === '/faturas' || pathname.startsWith('/faturas/')) return 'invoices';
  if (pathname === '/entidades' || pathname.startsWith('/entidades/')) return 'merchants';
  if (pathname === '/plano' || pathname.startsWith('/plano/')) return 'plan';
  return null;
}

/**
 * Link de uma seção. O `aria-current` é calculado pela seção (vale também em `/faturas/$id`), não
 * pelo casamento exato da URL; o `mes` da URL atual passa adiante.
 */
function NavLink({
  item,
  active,
  mes,
  className,
  children,
}: {
  item: NavItem;
  active: boolean;
  mes: string | undefined;
  className: string;
  children: ReactNode;
}) {
  const common = {
    className,
    'aria-current': active ? ('page' as const) : undefined,
    activeOptions: { exact: true, includeSearch: true },
    // Sem o `aria-current` automático do router (ele só olha a URL exata).
    activeProps: {},
  };
  if (item.section === 'overview') {
    return (
      <Link to="/" search={{ mes }} {...common}>
        {children}
      </Link>
    );
  }
  if (item.section === 'transactions') {
    return (
      <Link to="/lancamentos" search={{ mes }} {...common}>
        {children}
      </Link>
    );
  }
  if (item.section === 'plan') {
    return (
      <Link to="/plano" search={{ mes }} {...common}>
        {children}
      </Link>
    );
  }
  if (item.section === 'merchants') {
    return (
      <Link to="/entidades" {...common}>
        {children}
      </Link>
    );
  }
  return (
    <Link to="/faturas" {...common}>
      {children}
    </Link>
  );
}

function useNavState() {
  const location = useRouterState({ select: (s) => s.location });
  return { section: sectionOf(location.pathname), mes: monthFromSearch(location.search) };
}

/** Sidebar do desktop (≥ 1024 px): marca, cinco itens e "Conta" no pé. */
function Sidebar() {
  const { section, mes } = useNavState();
  const desktop = useDesktop();
  return (
    <aside className="fixed inset-y-0 left-0 z-20 hidden w-[232px] flex-col border-r border-border bg-card py-5 pr-3 pl-[calc(12px+env(safe-area-inset-left))] lg:flex">
      <Link to="/" className="inline-flex min-h-11 items-center self-start rounded-md pl-2">
        <Brand />
      </Link>
      <nav aria-label="Principal" className="mt-6 flex-1">
        <ul className="flex flex-col gap-1">
          {NAV.map((item) => {
            const active = item.section === section;
            return (
              <li key={item.section}>
                <NavLink
                  item={item}
                  active={active}
                  mes={mes}
                  className="group flex min-h-11 items-center gap-3 rounded-md px-3 text-md font-medium text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
                >
                  <item.Icon
                    size={20}
                    strokeWidth={1.75}
                    aria-hidden="true"
                    className="shrink-0 group-aria-[current=page]:text-primary"
                  />
                  {item.label}
                </NavLink>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="border-t border-border pt-3">
        {/* Só o menu do arranjo ativo existe no DOM (um popover por vez). */}
        {desktop ? <AccountMenu variant="sidebar" /> : null}
      </div>
    </aside>
  );
}

/** Header do celular/tablet (< 1024 px): marca + botão de conta, 56 px + safe area. */
function MobileHeader() {
  const desktop = useDesktop();
  return (
    <header className="sticky top-0 z-20 border-b border-border bg-background pt-[env(safe-area-inset-top)] lg:hidden">
      <div className={`${HEADER_COLUMN} flex h-14 items-center justify-between`}>
        <Link to="/" className="inline-flex min-h-11 items-center rounded-md">
          <Brand />
        </Link>
        {desktop ? null : <AccountMenu variant="header" />}
      </div>
    </header>
  );
}

/** Barra inferior (< 1024 px): quatro abas, 64 px + safe area, sempre visível. */
function BottomNav() {
  const { section, mes } = useNavState();
  return (
    <nav
      aria-label="Principal"
      className="bottom-nav fixed inset-x-0 bottom-0 z-20 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <ul className="grid h-16 grid-cols-4">
        {BOTTOM_NAV.map((item) => (
          <li key={item.section} className="flex">
            <NavLink
              item={item}
              active={item.section === section}
              mes={mes}
              className="group flex flex-1 flex-col items-center justify-center gap-1 text-xs font-medium text-muted-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
            >
              <span className="inline-flex h-7 w-14 items-center justify-center rounded-full group-aria-[current=page]:bg-muted group-aria-[current=page]:text-primary">
                <item.Icon size={24} strokeWidth={1.75} aria-hidden="true" />
              </span>
              {item.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Ao trocar de seção pela navegação, o foco vai para o h1 da nova tela (anúncio do título). Trocar
 * só o search (`?mes`, filtros) ou a fatura aberta não move o foco.
 */
function useFocusTitleOnSectionChange() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const section = sectionOf(pathname);
  const previous = useRef(section);
  useEffect(() => {
    if (previous.current === section) return;
    previous.current = section;
    requestAnimationFrame(() => {
      // Com âncora (`/plano?mes=…#sem-limite`, vindo da home), a própria tela leva o foco ao alvo.
      const hash = window.location.hash.slice(1);
      if (hash && document.getElementById(hash)) return;
      document.querySelector<HTMLElement>('#conteudo h1')?.focus();
    });
  }, [section]);
}

/** Layout das rotas protegidas. */
export function AppLayout() {
  useFocusTitleOnSectionChange();

  return (
    <ToastProvider>
      <CategoryPickerProvider>
        <div className="min-h-dvh">
          <SkipLink />
          <Sidebar />
          <MobileHeader />
          <BottomNav />
          <div className="lg:pl-[232px]">
            <main
              id="conteudo"
              tabIndex={-1}
              className="app-main mx-auto flex w-full max-w-[1184px] flex-col gap-6 px-4 pt-6 md:px-6 lg:px-8 lg:pt-7 lg:pb-12"
            >
              <Outlet />
            </main>
          </div>
        </div>
      </CategoryPickerProvider>
    </ToastProvider>
  );
}

/** Enquanto o guard confere a sessão: só a marca. Nada do conteúdo protegido. */
export function BootSplash() {
  return (
    <div className="flex min-h-dvh flex-col items-center pt-[38dvh]">
      <BrandMark className="size-12" />
      <p role="status" className="sr-only">
        Carregando…
      </p>
    </div>
  );
}

/** Header simples (marca, sem botão de conta): erro de boot. */
function PlainHeader() {
  return (
    <header className="sticky top-0 z-10 border-b border-border bg-background pt-[env(safe-area-inset-top)]">
      <div className={`${HEADER_COLUMN} flex h-14 items-center justify-between`}>
        <Link to="/" className="inline-flex min-h-11 items-center rounded-md">
          <Brand />
        </Link>
      </div>
    </header>
  );
}

/**
 * Falha ao conferir a sessão no `_app` (rede ou 5xx): não manda para o login, porque a sessão pode
 * estar válida. Sem sidebar, barra inferior nem botão de conta em nenhuma largura.
 */
export function BootError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [retrying, setRetrying] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = 'YuFin';
    titleRef.current?.focus();
  }, []);

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    try {
      await queryClient.resetQueries({ queryKey: sessionQueryKey });
      reset();
      await router.invalidate();
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <PlainHeader />
      <main id="conteudo" className={`${HEADER_COLUMN} flex flex-col gap-6 pt-6`}>
        <div className="flex max-w-[480px] flex-col gap-6">
          <h1 ref={titleRef} tabIndex={-1} className="text-2xl font-semibold tracking-tight">
            O YuFin não abriu
          </h1>
          <Notice variant="error" role="alert">
            {error instanceof TypeError ? NETWORK_ERROR_MESSAGE : SERVER_ERROR_MESSAGE}
          </Notice>
          <div>
            <NeutralButton onClick={retry} busy={retrying}>
              {retrying ? 'Tentando…' : 'Tentar de novo'}
            </NeutralButton>
          </div>
        </div>
      </main>
    </div>
  );
}

export function NotFound() {
  useEffect(() => {
    document.title = 'YuFin';
  }, []);

  return (
    <main
      id="conteudo"
      className="mx-auto flex w-full flex-col gap-6 px-4 pt-[calc(env(safe-area-inset-top)+1.5rem)] md:w-[380px] md:px-0 md:pt-[18vh]"
    >
      <Brand />
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Página não encontrada</h1>
        <p className="text-md text-muted-foreground">Esse endereço não existe no YuFin.</p>
      </div>
      <Link
        to="/"
        className="inline-flex min-h-12 w-full items-center justify-center rounded-md bg-primary px-4 text-base font-medium text-primary-foreground hover:bg-primary/90 active:bg-primary/85"
      >
        Voltar ao início
      </Link>
    </main>
  );
}
