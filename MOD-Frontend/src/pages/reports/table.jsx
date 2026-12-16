import { useTranslation } from 'react-i18next';
import { grams, longDate, money } from '@/lib/format';
import { cn } from '@/lib/utils';
import { currencyOf } from './defs';

// A report's rows and totals, the same on screen and on paper (`paper` = print colours).

const RIGHT = new Set(['g', 'signed', 'money', 'int']);

function Cell({ col, row, data }) {
  const { t } = useTranslation();
  const v = row[col.key];
  if (v == null || v === '') return '—';
  switch (col.kind) {
    case 'date':
      return longDate(v);
    case 'g':
      return grams(v);
    case 'signed':
      return <span className={cn(Number(v) < 0 && 'text-destructive')}>{grams(v)}</span>;
    case 'money': {
      const c = currencyOf(col, row, data);
      return c ? money(v, c) : grams(v, 2);
    }
    case 'value':
      return t(`reports.values.${v}`, { defaultValue: String(v).replaceAll('_', ' ') });
    default:
      return String(v);
  }
}

export function ReportTable({ def, data, paper }) {
  const { t } = useTranslation();
  const rows = data?.rows ?? [];
  // Reports of more than 8 columns use tighter cells, so they fit without scrolling sideways.
  const px = def.columns.length > 8 ? 'px-2.5' : 'px-4';
  const head = paper ? 'border-y border-paper-line text-left' : 'bg-muted text-left text-xs text-muted-foreground';
  return (
    <div className={paper ? '' : 'overflow-hidden rounded-lg border bg-card shadow-sm'}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className={head}>
            <tr>
              {def.columns.map((c) => (
                <th key={c.key} className={cn(paper ? 'py-2 pr-2 font-semibold' : `${px} py-3 font-medium`, RIGHT.has(c.kind) && 'text-right')}>
                  {t(`reports.col.${c.key}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={paper ? '' : 'divide-y'}>
            {rows.map((r, i) => (
              <tr key={i} className={paper ? 'border-b border-paper-line' : ''}>
                {def.columns.map((c) => (
                  <td key={c.key} className={cn(paper ? 'py-1.5 pr-2' : `${px} py-2.5`, RIGHT.has(c.kind) && 'text-right tabular-nums')}>
                    <Cell col={c} row={r} data={data} />
                  </td>
                ))}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={def.columns.length} className="px-4 py-10 text-center text-muted-foreground">
                  {t('reports.empty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Totals: grouped ones ({ "purchase XOF": { amount… } }) or the cash book's opening/in/out/closing. */
export function ReportTotals({ def, data, paper }) {
  const { t } = useTranslation();
  if (!data) return null;
  const box = paper ? 'rounded border border-paper-line p-3' : 'rounded-lg border bg-card p-4 shadow-sm';
  if (def.key === 'cash-book') {
    const c = data.account?.currency_code;
    const items = [
      ['opening', data.opening],
      ['money_in', data.totals?.money_in],
      ['money_out', data.totals?.money_out],
      ['closing', data.closing],
    ];
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label={t('reports.totals')}>
        {items.map(([k, v]) => (
          <div key={k} className={box}>
            <p className="text-xs font-medium text-muted-foreground">{t(`reports.col.${k}`)}</p>
            <p className={cn('mt-1 text-xl font-semibold tabular-nums', k === 'money_out' && !paper && 'text-destructive')}>{money(v ?? 0, c)}</p>
          </div>
        ))}
      </div>
    );
  }
  const groups = Object.entries(data.totals ?? {});
  if (!groups.length) return null;
  const label = (k) =>
    k
      .replace('held for others', 'held_for_others')
      .split(' ')
      .map((w) => t(`reports.values.${w}`, { defaultValue: w }))
      .join(' · ');
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label={t('reports.totals')}>
      {groups.map(([k, v]) => {
        const currency = def.key === 'purchases-sales' ? k.split(' ').pop() : null;
        return (
          <div key={k} className={box}>
            <p className="mb-1 text-xs font-medium text-muted-foreground">{label(k)}</p>
            {def.totals.map((f) => (
              <p key={f} className="flex justify-between gap-4 text-sm tabular-nums">
                <span className="text-muted-foreground">{t(`reports.col.${f}`)}</span>
                <span className="font-semibold">{f.endsWith('_g') ? `${grams(v[f] ?? 0)} g` : money(v[f] ?? 0, currency)}</span>
              </p>
            ))}
          </div>
        );
      })}
    </div>
  );
}
