import { useTranslation } from 'react-i18next';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart';
import { cn } from '@/lib/utils';
import { SERIES } from './series';

// Rate history line chart. One y-axis; series keep their colour by entity (fixed slot order
// from the validated dataviz palette, with selected dark-mode steps), never by rank.
export function RateChart({ title, series, rows, empty }) {
  const config = Object.fromEntries(series.map((s) => [s.key, { label: s.label, theme: SERIES[s.slot % SERIES.length] }]));
  if (!rows.length) return <p className="py-16 text-center text-sm text-muted-foreground">{empty}</p>;
  return (
    <figure className="space-y-2">
      <figcaption className="text-sm font-medium">{title}</figcaption>
      <ChartContainer config={config} className="aspect-auto h-64 w-full">
        <LineChart data={rows} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis tickLine={false} axisLine={false} width={64} domain={['auto', 'auto']} tickFormatter={(v) => Number(v).toLocaleString()} />
          <ChartTooltip cursor content={<ChartTooltipContent />} />
          <ChartLegend content={<ChartLegendContent />} />
          {series.map((s) => (
            <Line key={s.key} dataKey={s.key} type="monotone" stroke={`var(--color-${s.key})`} strokeWidth={2} dot={rows.length < 30 ? { r: 3 } : false} activeDot={{ r: 5 }} connectNulls />
          ))}
        </LineChart>
      </ChartContainer>
    </figure>
  );
}

/** 7 / 30 / 90 days, as in the Stitch design. */
export function RangePicker({ value, onChange }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t('metal.range')} className="inline-flex rounded-lg border bg-muted p-1">
      {[7, 30, 90].map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={value === d}
          onClick={() => onChange(d)}
          className={cn('rounded-md px-3 py-1 text-sm', value === d ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}
        >
          {t('metal.days', { count: d })}
        </button>
      ))}
    </div>
  );
}

/** Small segmented control (AM/PM, Gold/Silver). */
export function Segmented({ label, options, value, onChange, full }) {
  return (
    <div role="group" aria-label={label} className={cn('rounded-lg border p-0.5', full ? 'flex w-full sm:h-10' : 'inline-flex')}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn('rounded-md px-3 py-1 text-xs font-medium transition-colors', full && 'flex-1 py-1.5', value === o.value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
