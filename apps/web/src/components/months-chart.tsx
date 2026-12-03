import type { OverviewMonth } from '@yufin/contracts';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatMoney,
  formatMoneyCompact,
  formatMonthAxis,
  formatMonthLong,
  formatSignedMoney,
} from '../format.ts';
import { ChartLegend } from './months-chart-legend.tsx';

// "Últimos 6 meses" (visao-geral.md; design-system §7): Recharts direto (sem o ChartContainer do
// shadcn, que injeta <style>), cores por `var(--token)` (o escuro troca sozinho), sem animação, um
// eixo só (juros na mesma escala: o valor pequeno é a verdade, o tooltip dá o número). O SVG é
// decorativo para o leitor de tela: a tabela `sr-only` tem os mesmos números.

interface Row {
  month: string;
  expenses: number;
  income: number;
  /** `null` em mês sem dados: sem ponto de juros (a linha começa no 1º mês com dados). */
  fees: number | null;
  net: number;
  hasData: boolean;
}

const TICK = { fill: 'var(--muted-foreground)', fontSize: 13 };

/** Tooltip próprio (card + sombra de popover, valores tabulares). */
function ChartTooltip({
  active,
  payload,
  showFees,
}: {
  active?: boolean;
  payload?: readonly { payload?: Row }[];
  showFees: boolean;
}) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="min-w-[220px] rounded-md border border-border bg-popover px-3 py-2.5 text-sm text-popover-foreground shadow-popover">
      <p className="mb-1.5 font-semibold">{formatMonthLong(row.month)}</p>
      {row.hasData ? (
        <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 tabular-nums">
          <dt className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-chart-expense" />
            Gastos
          </dt>
          <dd className="text-right">{formatMoney(row.expenses)}</dd>
          <dt className="inline-flex items-center gap-1.5 text-muted-foreground">
            <span aria-hidden="true" className="size-2.5 rounded-[3px] bg-chart-income" />
            Receitas
          </dt>
          <dd className="text-right">{formatMoney(row.income)}</dd>
          {showFees ? (
            <>
              <dt className="inline-flex items-center gap-1.5 text-muted-foreground">
                <span aria-hidden="true" className="h-0.5 w-2.5 bg-interest" />
                Juros e encargos
              </dt>
              <dd className="text-right text-interest">{formatMoney(row.fees ?? 0)}</dd>
            </>
          ) : null}
          <dt className="mt-1 border-t border-border pt-1 font-medium">Saldo</dt>
          <dd
            className={`mt-1 border-t border-border pt-1 text-right font-medium ${row.net > 0 ? 'text-income' : ''}`}
          >
            {formatSignedMoney(row.net)}
          </dd>
        </dl>
      ) : (
        <p className="text-muted-foreground">Sem dados</p>
      )}
    </div>
  );
}

/** Rótulo do eixo X: o mês selecionado em `foreground`/600 com um traço 2 × 16 embaixo. */
function MonthTick({
  x,
  y,
  payload,
  selected,
  rows,
}: {
  x?: number | string;
  y?: number | string;
  payload?: { value?: string };
  selected: string;
  rows: Row[];
}) {
  const month = payload?.value ?? '';
  const cx = Number(x ?? 0);
  const cy = Number(y ?? 0);
  const isSelected = month === selected;
  const hasData = rows.find((r) => r.month === month)?.hasData ?? false;
  return (
    <g>
      <text
        x={cx}
        y={cy + 14}
        textAnchor="middle"
        fontSize={13}
        fontWeight={isSelected ? 600 : 400}
        fill={isSelected && hasData ? 'var(--foreground)' : 'var(--muted-foreground)'}
      >
        {formatMonthAxis(month)}
      </text>
      {isSelected ? (
        <rect x={cx - 8} y={cy + 22} width={16} height={2} rx={1} fill="var(--foreground)" />
      ) : null}
    </g>
  );
}

/** Export padrão: a Visão geral carrega o gráfico (e o Recharts) sob demanda. */
export default function MonthsChart({
  months,
  selected,
  compact,
  onSelect,
}: {
  months: OverviewMonth[];
  selected: string;
  compact: boolean;
  onSelect: (month: string) => void;
}) {
  const rows: Row[] = months.map((m) => ({
    month: m.month,
    expenses: m.expensesCents,
    income: m.incomeCents,
    fees: m.transactionCount > 0 ? m.feesCents : null,
    net: m.netCents,
    hasData: m.transactionCount > 0,
  }));
  const showFees = rows.some((r) => (r.fees ?? 0) > 0);
  const withData = rows.filter((r) => r.hasData).length;

  if (withData < 2) {
    return (
      <p className="text-sm text-muted-foreground">
        A evolução aparece quando houver pelo menos 2 meses importados.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="lg:hidden">
        <ChartLegend showFees={showFees} />
      </div>
      <div aria-hidden="true" className="months-chart cursor-pointer select-none">
        <ResponsiveContainer width="100%" height={compact ? 200 : 240}>
          <ComposedChart
            data={rows}
            margin={{ top: 8, right: 4, left: 0, bottom: 8 }}
            barGap={2}
            barCategoryGap="28%"
            accessibilityLayer={false}
            onClick={(state) => {
              const label = state?.activeLabel;
              if (typeof label === 'string') onSelect(label);
            }}
          >
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis
              dataKey="month"
              axisLine={{ stroke: 'var(--input)' }}
              tickLine={false}
              interval={0}
              height={36}
              tick={(props: {
                x?: number | string;
                y?: number | string;
                payload?: { value?: string };
              }) => <MonthTick {...props} selected={selected} rows={rows} />}
            />
            <YAxis
              width={compact ? 68 : 76}
              axisLine={false}
              tickLine={false}
              tick={TICK}
              tickCount={5}
              tickFormatter={(v: number) => formatMoneyCompact(v)}
            />
            <Tooltip
              cursor={false}
              isAnimationActive={false}
              content={(props) => (
                <ChartTooltip
                  active={props.active}
                  payload={props.payload as readonly { payload?: Row }[] | undefined}
                  showFees={showFees}
                />
              )}
            />
            <Bar
              dataKey="expenses"
              name="Gastos"
              fill="var(--chart-expense)"
              radius={[4, 4, 0, 0]}
              barSize={compact ? 10 : 16}
              isAnimationActive={false}
            />
            <Bar
              dataKey="income"
              name="Receitas"
              fill="var(--chart-income)"
              radius={[4, 4, 0, 0]}
              barSize={compact ? 10 : 16}
              isAnimationActive={false}
            />
            {showFees ? (
              <Line
                dataKey="fees"
                name="Juros e encargos"
                type="linear"
                stroke="var(--interest)"
                strokeWidth={2}
                dot={{ r: 4, fill: 'var(--interest)', stroke: 'var(--card)', strokeWidth: 2 }}
                activeDot={{ r: 5, fill: 'var(--interest)', stroke: 'var(--card)', strokeWidth: 2 }}
                isAnimationActive={false}
              />
            ) : null}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {/* `sr-only` na própria <table> não funciona: tabela ignora width 1px e estoura a página. */}
      <div className="sr-only">
        <table>
          <caption>Gastos, receitas e juros dos últimos 6 meses</caption>
          <thead>
            <tr>
              <th scope="col">Mês</th>
              <th scope="col">Gastos</th>
              <th scope="col">Receitas</th>
              <th scope="col">Juros e encargos</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.month}>
                <th scope="row">{formatMonthLong(r.month)}</th>
                <td>{r.hasData ? formatMoney(r.expenses) : 'Sem dados'}</td>
                <td>{r.hasData ? formatMoney(r.income) : 'Sem dados'}</td>
                <td>{r.hasData ? formatMoney(r.fees ?? 0) : 'Sem dados'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
