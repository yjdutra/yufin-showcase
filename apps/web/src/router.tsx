import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { LoginSearchSchema, safeRedirect, sessionQuery } from './auth.ts';
import { AppLayout, BootError, BootSplash, NotFound } from './components/shell.tsx';
import { InvoiceDetailPage, InvoicesIndex, InvoicesLayout } from './routes/invoices.tsx';
import { LoginPage } from './routes/login.tsx';
import { MerchantsPage } from './routes/merchants.tsx';
import { OverviewPage } from './routes/overview.tsx';
import { PlanPage } from './routes/plan.tsx';
import { TransactionsPage } from './routes/transactions.tsx';
import {
  MerchantsSearchSchema,
  OverviewSearchSchema,
  PlanSearchSchema,
  TransactionsSearchSchema,
} from './search.ts';

// TanStack Router em modo code-based (sem gerador de rotas).
//
// Árvore:
//   __root
//   ├── /login        público; guard inverso (já autenticado → redirect)
//   └── _app          layout protegido (sidebar/header + barra inferior); guard por sessão
//       ├── /                     Visão geral      ?mes
//       ├── /lancamentos          Lançamentos      ?mes, fatura, q, conta, tipo, cat, entidade, periodo
//       ├── /entidades            Entidades        ?q, sem, mes
//       ├── /plano                Plano            ?mes (só o card de metas usa)
//       └── /faturas              Faturas (lista + Outlet)
//           ├── /                 escolhe a fatura padrão e redireciona
//           └── /$invoiceId       detalhe

export interface RouterContext {
  queryClient: QueryClient;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  notFoundComponent: NotFound,
});

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: '_app',
  component: AppLayout,
  errorComponent: BootError,
  // Sem flash de conteúdo protegido: nada renderiza antes da sessão ser conferida.
  beforeLoad: async ({ context, location }) => {
    const state = await context.queryClient.ensureQueryData({
      ...sessionQuery,
      revalidateIfStale: true,
    });
    if (!state.authenticated) {
      throw redirect({ to: '/login', search: { redirect: location.href }, replace: true });
    }
    return { session: state.session };
  },
});

// Search inválido é ignorado (cada campo tem `.catch`), nunca vira erro de rota.
const overviewRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/',
  validateSearch: (search) => OverviewSearchSchema.parse(search),
  component: OverviewPage,
});

const transactionsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/lancamentos',
  validateSearch: (search) => TransactionsSearchSchema.parse(search),
  component: TransactionsPage,
});

const merchantsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/entidades',
  validateSearch: (search) => MerchantsSearchSchema.parse(search),
  component: MerchantsPage,
});

const planRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/plano',
  validateSearch: (search) => PlanSearchSchema.parse(search),
  component: PlanPage,
});

const invoicesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/faturas',
  component: InvoicesLayout,
});

const invoicesIndexRoute = createRoute({
  getParentRoute: () => invoicesRoute,
  path: '/',
  component: InvoicesIndex,
});

const invoiceDetailRoute = createRoute({
  getParentRoute: () => invoicesRoute,
  path: '$invoiceId',
  component: InvoiceDetailPage,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: (search) => LoginSearchSchema.parse(search),
  beforeLoad: async ({ context, search }) => {
    let authenticated = false;
    try {
      authenticated = (await context.queryClient.ensureQueryData(sessionQuery)).authenticated;
    } catch {
      // Sem conseguir conferir a sessão, o form aparece mesmo assim (o envio mostra o erro).
      // A tela "O YuFin não abriu" é só do `_app`.
      return;
    }
    if (authenticated) throw redirect({ href: safeRedirect(search.redirect), replace: true });
  },
  // Remonta ao mudar o motivo (ex.: já no `/login` e chega `motivo=saiu`): o aviso vem do search.
  component: function LoginRoute() {
    const { motivo } = loginRoute.useSearch();
    return <LoginPage key={motivo ?? ''} />;
  },
});

const routeTree = rootRoute.addChildren([
  appRoute.addChildren([
    overviewRoute,
    transactionsRoute,
    merchantsRoute,
    planRoute,
    invoicesRoute.addChildren([invoicesIndexRoute, invoiceDetailRoute]),
  ]),
  loginRoute,
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: 'intent',
    // O cache é do TanStack Query; o preload do router não guarda cópia própria.
    defaultPreloadStaleTime: 0,
    defaultPendingComponent: BootSplash,
    defaultPendingMs: 300,
    defaultPendingMinMs: 300,
    scrollRestoration: true,
  });
}

export type AppRouter = ReturnType<typeof createAppRouter>;

declare module '@tanstack/react-router' {
  interface Register {
    router: AppRouter;
  }
}
