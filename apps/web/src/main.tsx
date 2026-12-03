// Primeiro import: configura o Zod antes de qualquer módulo construir schemas (ver zod-config.ts).
import './zod-config.ts';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { claimSessionExpiry, isUnauthenticated, sessionQueryKey } from './auth.ts';
import { createAppRouter } from './router.tsx';
import './styles.css';

/**
 * 401 `UNAUTHENTICATED` em qualquer query/mutation (docs/ux/telas/shell.md, "Sessão expirada"):
 * a sessão acabou (expirou, foi revogada pelo MCP ou o cookie sumiu). Limpa o cache e vai uma
 * única vez para o login, avisando e guardando onde estava. `meta.authRedirect: false` desliga.
 */
function onAuthError(error: unknown, meta: { authRedirect?: boolean } | undefined) {
  if (meta?.authRedirect === false || !isUnauthenticated(error)) return;
  const { pathname, href } = router.state.location;
  if (pathname === '/login' || !claimSessionExpiry()) return;
  queryClient.clear();
  void router.navigate({
    to: '/login',
    search: { motivo: 'expirada', redirect: href },
    replace: true,
  });
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (error, query) => onAuthError(error, query.meta) }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _result, mutation) => onAuthError(error, mutation.meta),
  }),
  defaultOptions: {
    queries: {
      // 401 não melhora com nova tentativa; o resto tenta uma vez.
      retry: (failureCount, error) => !isUnauthenticated(error) && failureCount < 1,
      refetchOnWindowFocus: true,
    },
  },
});

const router = createAppRouter(queryClient);

// Voltar/avançar restaurando a página do bfcache (ex.: depois de sair): reconfere a sessão.
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  queryClient.removeQueries({ queryKey: sessionQueryKey });
  void router.invalidate();
});

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Elemento #root não encontrado em index.html');

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
