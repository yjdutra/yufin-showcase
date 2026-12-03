import type { ReactNode } from 'react';

/**
 * Cabeçalho de página (docs/ux/telas/shell.md): h1 `text-2xl`/600 com `tabIndex=-1` (alvo de foco
 * ao trocar de tela), ações à direita no desktop e abaixo no celular, linha de apoio.
 */
export function PageHeader({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-1">
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <h1 tabIndex={-1} className="text-2xl font-semibold tracking-tight">
          {title}
        </h1>
        {actions ? <div className="-ml-3 lg:ml-0">{actions}</div> : null}
      </div>
      {children}
    </header>
  );
}
