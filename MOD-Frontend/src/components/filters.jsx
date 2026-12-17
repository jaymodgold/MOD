import { useTranslation } from 'react-i18next';
import { CalendarDays, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { shortDate } from '@/lib/format';

// Filter controls as in the Stitch lists: a dropdown reading "Type: All" and one date-range button
// reading "Oct 1 – Oct 28, 2024".

export const ALL = '__all';

/**
 * options = [[value, label]]; value '' or ALL = all. The trigger shows "Label: Value"; the first item
 * is "All" (allLabel) unless `noAll`.
 */
export function FilterSelect({ label, value, onChange, options, allLabel, noAll, className }) {
  const { t } = useTranslation();
  const v = value === '' || value == null ? ALL : String(value);
  return (
    <Select value={v} onValueChange={(x) => x && onChange(x === ALL ? '' : x)}>
      <SelectTrigger className={cn('w-full justify-start gap-1.5 bg-card text-xs font-medium data-[size=default]:h-9 sm:w-auto sm:min-w-40 [&>svg:last-child]:ml-auto', className)} aria-label={label}>
        <span className="text-foreground">{label}:</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {!noAll && <SelectItem value={ALL}>{allLabel ?? t('filters.all')}</SelectItem>}
        {options.map(([o, l]) => (
          <SelectItem key={String(o)} value={String(o)}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** One button with the period ("Oct 1 – Oct 28, 2024" or "Any date"); From / To inside. Values YYYY-MM-DD. */
export function DateRange({ from, to, onChange, label, className }) {
  const { t } = useTranslation();
  const day = (d) => shortDate(`${d}T12:00:00`);
  const text = from && to ? `${day(from).replace(/,? \d{4}$/, (y) => (from.slice(0, 4) === to.slice(0, 4) ? '' : y))} – ${day(to)}` : from ? `${t('filters.from')} ${day(from)}` : to ? `${t('filters.until')} ${day(to)}` : t('filters.anyDate');
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" className={cn('h-9 justify-start gap-2 bg-card text-xs font-medium', className)} aria-label={label ?? t('filters.period')}>
          <CalendarDays className="size-4 text-muted-foreground" />
          {text}
          <ChevronDown className="size-4 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="space-y-3">
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">{t('filters.from')}</span>
          <Input type="date" aria-label={t('filters.from')} value={from ?? ''} onChange={(e) => onChange({ from: e.target.value, to })} />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground">{t('filters.until')}</span>
          <Input type="date" aria-label={t('filters.until')} value={to ?? ''} onChange={(e) => onChange({ from, to: e.target.value })} />
        </label>
        {(from || to) && (
          <Button variant="ghost" size="sm" onClick={() => onChange({ from: '', to: '' })}>
            {t('filters.clear')}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
