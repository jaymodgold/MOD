import { useTranslation } from 'react-i18next';
import { Scale, TrendingDown, TrendingUp } from 'lucide-react';
import { grams } from '@/lib/format';
import { ReportTable, ReportTotals } from './table';
import { AuditView, ClosingView, ProfitLossView } from './views';

/** Positions: total long, total short and the net, over the open lines (Stitch "Report: bullion positions"). */
function PositionCards({ rows }) {
  const { t } = useTranslation();
  const longs = rows.filter((r) => Number(r.net_g) > 0);
  const shorts = rows.filter((r) => Number(r.net_g) < 0);
  const long = longs.reduce((a, r) => a + Number(r.net_g), 0);
  const short = shorts.reduce((a, r) => a - Number(r.net_g), 0);
  const net = long - short;
  const sign = net > 0 ? '+' : net < 0 ? '-' : '';
  const cards = [
    [t('reports.cards.long'), TrendingUp, `${grams(long)} g`, t('reports.cards.lines', { count: longs.length })],
    [t('reports.cards.short'), TrendingDown, `${grams(short)} g`, t('reports.cards.lines', { count: shorts.length })],
    [t('reports.cards.net'), Scale, `${sign}${grams(Math.abs(net))} g`, net > 0 ? t('reports.cards.netLong') : net < 0 ? t('reports.cards.netShort') : t('reports.cards.flat')],
  ];
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map(([label, Icon, value, note]) => (
        <div key={label} className="rounded-lg border bg-card p-5 shadow-sm">
          <p className="flex items-center justify-between text-sm font-medium text-muted-foreground">
            {label} <Icon className="size-5" />
          </p>
          <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
          <p className="mt-1 text-xs text-muted-foreground">{note}</p>
        </div>
      ))}
    </div>
  );
}

/** A report's content: its own view, or totals and the table. Same on screen and paper. */
export function ReportBody({ def, v, data, paper, page, setPage }) {
  if (def.view === 'pl') return <ProfitLossView def={def} v={v} data={data} paper={paper} />;
  if (def.view === 'closing') return <ClosingView data={data} paper={paper} />;
  if (def.view === 'audit') return <AuditView data={data} paper={paper} page={page} setPage={setPage} />;
  return (
    <>
      {!paper && def.key === 'positions' && <PositionCards rows={data?.rows ?? []} />}
      <ReportTotals def={def} data={data} paper={paper} />
      <ReportTable def={def} data={data} paper={paper} />
    </>
  );
}
