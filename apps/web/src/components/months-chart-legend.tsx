import type { OverviewMonth } from '@yufin/contracts';

// Legenda de "Últimos 6 meses" em arquivo próprio: o gráfico (Recharts) é carregado sob demanda e
// a legenda do desktop aparece no cabeçalho do card sem puxar o Recharts junto.

export function ChartLegend({ showFees }: { showFees: boolean }) {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <li className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-chart-expense" />
        Gastos
      </li>
      <li className="inline-flex items-center gap-1.5">
        <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-chart-income" />
        Receitas
      </li>
      {showFees ? (
        <li className="inline-flex items-center gap-1.5">
          <svg aria-hidden="true" width="18" height="10" viewBox="0 0 18 10">
            <line x1="0" y1="5" x2="18" y2="5" stroke="var(--interest)" strokeWidth="2" />
            <circle cx="9" cy="5" r="3" fill="var(--interest)" />
          </svg>
          Juros e encargos
        </li>
      ) : null}
    </ul>
  );
}

/** Legenda do desktop (à direita do título do card). */
export function MonthsChartLegend({ months }: { months: OverviewMonth[] }) {
  const withData = months.filter((m) => m.transactionCount > 0);
  // Com menos de 2 meses o card mostra só um texto: sem legenda (visao-geral.md).
  if (withData.length < 2) return null;
  const showFees = withData.some((m) => m.feesCents > 0);
  return (
    <div className="hidden lg:block">
      <ChartLegend showFees={showFees} />
    </div>
  );
}
