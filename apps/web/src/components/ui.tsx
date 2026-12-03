import { type ReactNode, useEffect, useSyncExternalStore } from 'react';
import { describeRequestError } from '../api-errors.ts';
import { NeutralButton } from './button.tsx';
import { Notice } from './notice.tsx';

// Peças comuns das telas da Etapa 03 (design-system §4, §5.13).

/** Card plano: superfície `card` + borda 1 px, `rounded-lg`, padding 20 (16 abaixo de 768). */
export const CARD = 'rounded-lg border border-border bg-card';
export const CARD_PADDED = `${CARD} p-4 md:p-5`;

/** Link de texto `text-sm`/500 `primary` com alvo de 44 px. */
export const TEXT_LINK =
  'inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-medium text-primary hover:underline underline-offset-4';

/** `matchMedia` como estado (sem render duplo de tabela e cards). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** ≥ 1024 px: sidebar, tabela, dois painéis. */
export function useDesktop(): boolean {
  return useMediaQuery('(min-width: 1024px)');
}

/** Título da aba: `Tela · YuFin`. */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = title ? `${title} · YuFin` : 'YuFin';
  }, [title]);
}

/** Erro de seção (§5.13): aviso + "Tentar de novo" só daquela query. */
export function SectionError({
  error,
  onRetry,
  busy,
}: {
  error: unknown;
  onRetry: () => void;
  busy: boolean;
}) {
  return (
    <div className="flex flex-col items-start gap-3">
      <Notice variant="error" role="alert">
        {describeRequestError(error)}
      </Notice>
      <NeutralButton onClick={onRetry} busy={busy}>
        {busy ? 'Tentando…' : 'Tentar de novo'}
      </NeutralButton>
    </div>
  );
}

/** Valor ainda carregando: "…" em `muted-foreground`. */
export function Pending({ className = '' }: { className?: string }) {
  return <span className={`text-muted-foreground ${className}`}>…</span>;
}

/**
 * Bloco reservado de carregamento (`muted` estático, sem pulsar). Só aparece depois de 300 ms
 * (classe `delayed-reveal`), como o splash.
 */
export function Placeholder({ className }: { className: string }) {
  return <div aria-hidden="true" className={`delayed-reveal rounded-md bg-muted ${className}`} />;
}

/** Linhas reservadas (lista ou tabela carregando). */
export function PlaceholderRows({ count, rowClass }: { count: number; rowClass: string }) {
  return (
    <div className="flex flex-col gap-2 p-4">
      {Array.from({ length: count }, (_, i) => (
        <Placeholder key={i} className={rowClass} />
      ))}
    </div>
  );
}

export function CardTitle({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <h2 id={id} className="text-lg font-semibold">
      {children}
    </h2>
  );
}
