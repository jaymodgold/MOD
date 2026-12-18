import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import i18n from 'i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { PaperLogo } from '@/components/paper-logo';
import { ppt } from '@/lib/format';

// Bon de livraison (B16), A4, always light and always in French as in the ledger; same layout as
// the other A4 prints (Stitch "MOD Gold — Print lab report"). Signatures for the carrier and the
// recipient.

const fr = (n) => (n == null || n === '' ? '—' : Number(n).toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 3 }));
const frDate = (v) => new Date(v).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });

export default function DeliveryNotePrint() {
  const t = i18n.getFixedT('fr');
  const { id } = useParams();
  const printed = useRef(false);
  const q = useQuery({ queryKey: ['deliveries', 'one', id], queryFn: async () => (await api(`/bullion/deliveries/${id}`)).data });

  useEffect(() => {
    if (!q.data || printed.current) return;
    printed.current = true;
    document.title = q.data.delivery_no;
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [q.data]);

  if (q.isPending) return <Skeleton className="m-8 h-96" />;
  if (q.isError) return <p className="p-8 text-paper-muted">{t('delivery.notFound')}</p>;
  const d = q.data;
  const office = d.location ?? {};

  return (
    <div className="min-h-svh bg-[#f8f9ff] py-8 print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 px-4 print:hidden">
        <Link to={`/bullion/deliveries/${d.id}`} className="inline-flex items-center gap-1 text-sm text-paper-muted hover:underline">
          <ArrowLeft className="size-4" /> {d.delivery_no}
        </Link>
        <Button onClick={() => window.print()}>
          <Printer /> {t('slip.print')}
        </Button>
      </div>
      <article className="mx-auto max-w-[210mm] space-y-6 bg-white p-10 text-[13px] text-paper-ink shadow-sm print:max-w-none print:p-0 print:shadow-none">
        <header className="flex items-start justify-between gap-6 border-b border-paper-line pb-4">
          <div>
            <p className="flex items-center gap-2.5 text-lg font-semibold">
              <PaperLogo />
              {t('slip.company')}
            </p>
            {office.name && (
              <p>
                {office.name} ({office.code})
              </p>
            )}
            {office.address && <p className="text-paper-muted">{office.address}</p>}
          </div>
          <div className="text-right">
            <h1 className="text-xl font-semibold">{t('delivery.noteTitle')}</h1>
            <p className="font-mono">{d.delivery_no}</p>
            <p className="text-paper-muted">{frDate(d.delivered_at)}</p>
          </div>
        </header>

        {d.status === 'cancelled' && <p className="font-semibold text-paper-error">{t('delivery.status.cancelled')}</p>}

        <dl className="grid grid-cols-2 gap-x-8 gap-y-2">
          <div>
            <dt className="text-paper-muted">{t('delivery.by')}</dt>
            <dd className="font-medium">
              {d.delivered_by.name}
              {d.delivered_by.phone && <span className="font-normal text-paper-muted"> · {d.delivered_by.phone}</span>}
            </dd>
          </div>
          <div>
            <dt className="text-paper-muted">{t('delivery.to')}</dt>
            <dd className="font-medium">
              {d.delivered_to.name}
              {d.delivered_to.phone && <span className="font-normal text-paper-muted"> · {d.delivered_to.phone}</span>}
            </dd>
          </div>
          <div>
            <dt className="text-paper-muted">{t('reception.metal')}</dt>
            <dd className="font-medium">{t(`metal.${d.metal}`)}</dd>
          </div>
        </dl>

        <table className="w-full border-collapse">
          <thead>
            <tr className="border-y border-paper-line text-left">
              <th className="py-2 pr-2 font-semibold">#</th>
              <th className="py-2 pr-2 font-semibold">{t('stock.col.code')}</th>
              <th className="py-2 pr-2 font-semibold">{t('delivery.reception')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('stock.col.gross')} (g)</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('stock.col.purity')}</th>
              <th className="py-2 text-right font-semibold">{t('stock.col.fine')} (g)</th>
            </tr>
          </thead>
          <tbody>
            {d.items.map((i) => (
              <tr key={i.id} className="border-b border-paper-line">
                <td className="py-1.5 pr-2">{i.line_no}</td>
                <td className="py-1.5 pr-2">{i.stock.stock_code}</td>
                <td className="py-1.5 pr-2">{i.stock.reception ? `${i.stock.reception.reception_no} · ${t('bars.ref', { n: i.stock.reception.line_no })}` : '—'}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{fr(i.stock.gross_weight_g)}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{fr(ppt(i.stock.purity_pct))}</td>
                <td className="py-1.5 text-right tabular-nums">{fr(i.stock.fine_weight_g)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-paper-line font-semibold">
              <td className="py-2 pr-2" colSpan={3}>
                {t('delivery.pieceCount', { count: d.totals.pieces })}
              </td>
              <td className="py-2 pr-2 text-right tabular-nums">{fr(d.totals.gross_weight_g)}</td>
              <td />
              <td className="py-2 text-right tabular-nums">{fr(d.totals.fine_weight_g)}</td>
            </tr>
          </tfoot>
        </table>

        {d.remarks && (
          <p>
            <span className="text-paper-muted">{t('reception.remarks')} :</span> {d.remarks}
          </p>
        )}

        <div className="grid grid-cols-2 gap-10 pt-10">
          {['delivery.signBy', 'delivery.signTo'].map((k) => (
            <div key={k} className="space-y-8">
              <p className="font-medium">{t(k)}</p>
              <p className="border-t border-paper-line pt-1 text-paper-muted">{t('lab.signDate')}</p>
            </div>
          ))}
        </div>
      </article>
    </div>
  );
}
