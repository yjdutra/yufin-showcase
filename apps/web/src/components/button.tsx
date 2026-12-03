import type { ReactNode } from 'react';

/** Botão neutro de 44 px (design-system §5.1). */
export function NeutralButton({
  onClick,
  busy,
  children,
  className = '',
  ...rest
}: {
  onClick: () => void;
  busy?: boolean;
  children: ReactNode;
  className?: string;
  'aria-label'?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-busy={busy || undefined}
      aria-label={rest['aria-label']}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-input bg-card px-4 text-base font-medium text-foreground hover:bg-muted ${className}`}
    >
      {children}
    </button>
  );
}
