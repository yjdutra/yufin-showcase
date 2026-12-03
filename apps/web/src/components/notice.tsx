import type { AriaRole, ReactNode } from 'react';
import { AlertIcon, ErrorIcon, InfoIcon } from './icons.tsx';

export type NoticeVariant = 'info' | 'warning' | 'error';

const STYLES: Record<NoticeVariant, { box: string; icon: string; Icon: typeof InfoIcon }> = {
  info: { box: 'bg-muted border-border', icon: 'text-muted-foreground', Icon: InfoIcon },
  warning: { box: 'bg-warning-soft border-warning/35', icon: 'text-warning', Icon: AlertIcon },
  error: { box: 'bg-danger-soft border-danger/35', icon: 'text-danger', Icon: ErrorIcon },
};

/**
 * Aviso de página/formulário (design-system §5.3). O ícone muda com a variante para o estado não
 * depender só da cor. `role`: `alert` para erro/atenção causados por ação, `status` para info.
 */
export function Notice({
  variant,
  role,
  children,
}: {
  variant: NoticeVariant;
  role?: AriaRole;
  children: ReactNode;
}) {
  const { box, icon, Icon } = STYLES[variant];
  return (
    <div role={role} className={`flex gap-2.5 rounded-md border px-3.5 py-3 ${box}`}>
      <Icon className={`size-5 ${icon}`} />
      <p className="text-sm text-foreground">{children}</p>
    </div>
  );
}
