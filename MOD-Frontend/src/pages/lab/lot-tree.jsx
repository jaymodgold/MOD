import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api';
import { grams } from '@/lib/format';
import { purityToKarat } from '../reception/calc';

// The inside of one lab lot (Lots tab): its bars grouped by reception, each with its result and links
// to the reception, the report and the certificate. Loaded when the lot is opened.

const karat = (pct) => (pct == null ? '—' : `${purityToKarat(Number(pct))} K`);

/** Items of a lot grouped by reception (stock records without a reception go in one group). */
function groupByReception(items) {
  const groups = [];
  for (const i of items) {
    const key = i.reception ? `r${i.reception.id}` : 'stock';
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, reception: i.reception, items: [] }));
    g.items.push(i);
  }
  return groups;
}

/** Where a bar went on: the invoices and the purity reports that carry it. */
export function BarLinks({ item }) {
  const { t } = useTranslation();
  const invoices = item.invoices ?? [];
  const reports = item.purity_reports ?? [];
  if (!invoices.length && !reports.length) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
      {invoices.map((i) => (
        <Link key={`i${i.id}`} className="hover:underline" to={`/bullion/invoices/${i.id}`} title={t(`invoices.type.${i.invoice_type}`)}>
          {i.invoice_no}
        </Link>
      ))}
      {reports.map((r) => (
        <Link key={`p${r.id}`} className="hover:underline" to={`/bullion/lab/purity/${r.id}`} title={t('lots.purityReport')}>
          {r.report_no}
        </Link>
      ))}
    </span>
  );
}

export function LotTree({ lotId }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['lab', 'lots', lotId], queryFn: async () => (await api(`/bullion/lab/lots/${lotId}`)).data });
  if (q.isPending) return <p className="px-4 py-3 text-sm text-muted-foreground">…</p>;
  if (q.isError) return <p className="px-4 py-3 text-sm text-destructive">{q.error.message}</p>;
  const lot = q.data;
  const groups = groupByReception(lot.items ?? []);
  return (
    <div className="space-y-3 border-t bg-muted/30 px-4 py-3">
      {groups.map((g) => (
        <div key={g.key} className="overflow-hidden rounded-lg border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/50 px-3 py-2 text-sm">
            {g.reception ? (
              <Link className="font-medium hover:underline" to={`/bullion/reception/${g.reception.id}`}>
                {g.reception.reception_no}
              </Link>
            ) : (
              <span className="font-medium">{t('lots.stockGroup')}</span>
            )}
            <span className="text-xs text-muted-foreground">
              {g.reception?.party?.name ? `${g.reception.party.name} · ` : ''}
              {t('lots.barsCount', { count: g.items.length })}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">{t('bars.refCol')}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('bars.weight')}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('lots.agreedCarat')}</th>
                  <th className="px-3 py-2 font-medium">{t('lots.labRef')}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('lots.ppt')}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('lots.labCarat')}</th>
                  <th className="px-3 py-2 font-medium">{t('lots.report')}</th>
                  <th className="px-3 py-2 font-medium">{t('lots.linked')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {g.items.map((i) => (
                  <tr key={i.id}>
                    <td className="px-3 py-2 whitespace-nowrap">{i.piece ? t('bars.ref', { n: i.piece.line_no }) : i.stock?.stock_code}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{grams(i.piece?.declared_gross_weight_g ?? i.stock?.gross_weight_g)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{i.piece?.declared_karat == null ? '—' : `${Number(i.piece.declared_karat)} K`}</td>
                    <td className="px-3 py-2">{i.report?.lab_ref ?? '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{i.report?.purity_ppt == null ? '—' : Number(i.report.purity_ppt)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{karat(i.report?.purity_pct)}</td>
                    <td className="px-3 py-2">
                      {i.report ? (
                        <Link className="hover:underline" to={`/bullion/lab/reports/${i.report.id}`}>
                          {i.report.report_no}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">{t('lots.noResult')}</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      <BarLinks item={i} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      {!groups.length && <p className="text-sm text-muted-foreground">{t('lots.noBars')}</p>}
      <div className="text-right">
        <Link className="text-sm font-medium hover:underline" to={`/bullion/lab/lots/${lot.id}`}>
          {t('lots.openLot')}
        </Link>
      </div>
    </div>
  );
}
