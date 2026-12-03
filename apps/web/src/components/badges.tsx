import type { BudgetStatusKind } from '@yufin/contracts';
import {
  ArrowLeftRight,
  BadgeCheck,
  CalendarClock,
  CircleAlert,
  CircleCheck,
  CircleDot,
  Layers,
  LockKeyhole,
  type LucideIcon,
  TriangleAlert,
} from 'lucide-react';
import type { InvoiceUiStatus } from '../queries.ts';

// Badges (design-system §5.9): pílula 24 px, ícone 14 + palavra. Nunca só ícone, nunca só cor.

const PILL = 'inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-medium';

const STATUS: Record<
  InvoiceUiStatus,
  { label: string; Icon: LucideIcon; box: string; icon: string }
> = {
  future: {
    label: 'Futura',
    Icon: CalendarClock,
    box: 'bg-muted text-muted-foreground',
    icon: '',
  },
  open: { label: 'Aberta', Icon: CircleDot, box: 'bg-muted text-foreground', icon: '' },
  closed: {
    label: 'Fechada',
    Icon: LockKeyhole,
    box: 'bg-warning-soft text-warning',
    icon: '',
  },
  overdue: {
    label: 'Vencida',
    Icon: CircleAlert,
    box: 'bg-danger-soft text-danger',
    icon: '',
  },
  paid: { label: 'Paga', Icon: CircleCheck, box: 'bg-muted text-foreground', icon: 'text-income' },
};

export function InvoiceStatusBadge({ status }: { status: InvoiceUiStatus }) {
  const { label, Icon, box, icon } = STATUS[status];
  return (
    <span className={`${PILL} ${box}`}>
      <Icon size={14} strokeWidth={1.75} aria-hidden="true" className={icon} />
      {label}
    </span>
  );
}

export const INVOICE_STATUS_LABEL: Record<InvoiceUiStatus, string> = {
  future: 'Futura',
  open: 'Aberta',
  closed: 'Fechada',
  overdue: 'Vencida',
  paid: 'Paga',
};

/** Transferência (⇄), sem fundo. "sem par" quando a outra perna ainda não foi encontrada. */
export function TransferBadge({ unpaired = false }: { unpaired?: boolean }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-xs font-medium text-muted-foreground">
      <ArrowLeftRight size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
      {unpaired ? 'Transferência · sem par' : 'Transferência'}
    </span>
  );
}

export function DebtMovementBadge() {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-xs font-medium text-muted-foreground">
      <Layers size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
      Movimento de dívida
    </span>
  );
}

/** Parcela `3/10` (o leitor de tela ouve "parcela 3 de 10"). */
export function InstallmentBadge({ index, count }: { index: number; count: number }) {
  return (
    <span className={`${PILL} bg-muted text-foreground tabular-nums`}>
      <span aria-hidden="true">
        {index}/{count}
      </span>
      <span className="sr-only">
        parcela {index} de {count}
      </span>
    </span>
  );
}

// Metas do mês (design-system §5.9): Atenção é triângulo e Estourou é círculo, então os dois se
// distinguem também pela forma.

export const BUDGET_STATUS_LABEL: Record<BudgetStatusKind, string> = {
  ok: 'No ritmo',
  attention: 'Atenção',
  over: 'Estourou',
  achieved: 'Atingida',
  upcoming: 'Futura',
};

const BUDGET_STATUS: Record<BudgetStatusKind, { Icon: LucideIcon; box: string; icon: string }> = {
  ok: { Icon: CircleCheck, box: 'bg-muted text-foreground', icon: 'text-income' },
  attention: { Icon: TriangleAlert, box: 'bg-warning-soft text-warning', icon: '' },
  over: { Icon: CircleAlert, box: 'bg-danger-soft text-danger', icon: '' },
  achieved: { Icon: BadgeCheck, box: 'bg-muted text-foreground', icon: 'text-income' },
  upcoming: { Icon: CalendarClock, box: 'bg-muted text-muted-foreground', icon: '' },
};

/**
 * Rótulo do badge de uma meta. Gasto exatamente no teto (`over` com `remainingCents = 0`) diz "No
 * teto" (mesma cor e ícone de estouro): "Estourou" ao lado de "pode gastar R$ 0,00" se contradiz.
 */
export function budgetStatusLabel(status: BudgetStatusKind, remainingCents: number): string {
  return status === 'over' && remainingCents === 0 ? 'No teto' : BUDGET_STATUS_LABEL[status];
}

export function BudgetStatusBadge({
  status,
  remainingCents,
}: {
  status: BudgetStatusKind;
  remainingCents: number;
}) {
  const { Icon, box, icon } = BUDGET_STATUS[status];
  return (
    <span className={`${PILL} ${box}`}>
      <Icon size={14} strokeWidth={1.75} aria-hidden="true" className={icon} />
      {budgetStatusLabel(status, remainingCents)}
    </span>
  );
}
