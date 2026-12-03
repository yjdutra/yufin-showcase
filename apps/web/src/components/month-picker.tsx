import { Link } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addMonths, formatMonthLong, formatMonthShort } from '../format.ts';

const ARROW =
  'inline-flex size-11 items-center justify-center rounded-md text-foreground hover:bg-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-55 aria-disabled:hover:bg-transparent';

/**
 * Seletor de mês (design-system §5.6) da tela atual (Visão geral ou Lançamentos). Os botões são `<Link>` (abrir em nova aba
 * funciona) que trocam só o `mes` e preservam os demais filtros; o Voltar volta ao mês anterior.
 * No limite, o link fica `aria-disabled`.
 */
export function MonthPicker({
  month,
  maxMonth,
  minMonth,
}: {
  month: string;
  maxMonth: string;
  minMonth?: string;
}) {
  const prev = addMonths(month, -1);
  const next = addMonths(month, 1);
  const prevDisabled = minMonth !== undefined && prev < minMonth;
  const nextDisabled = next > maxMonth;

  return (
    <div className="flex items-center">
      <Link
        to="."
        search={(s: Record<string, unknown>) => ({ ...s, mes: prev })}
        disabled={prevDisabled}
        aria-label="Mês anterior"
        className={ARROW}
      >
        <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
      </Link>
      <span
        aria-live="polite"
        className="min-w-[120px] text-center text-md font-semibold tabular-nums md:min-w-[168px]"
      >
        <span className="md:hidden">{formatMonthShort(month)}</span>
        <span className="hidden md:inline">{formatMonthLong(month)}</span>
      </span>
      <Link
        to="."
        search={(s: Record<string, unknown>) => ({ ...s, mes: next })}
        disabled={nextDisabled}
        aria-label="Próximo mês"
        className={ARROW}
      >
        <ChevronRight size={20} strokeWidth={1.75} aria-hidden="true" />
      </Link>
    </div>
  );
}
