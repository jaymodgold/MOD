import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { dateTime, grams, pptText } from '@/lib/format';
import { PaperLogo } from '@/components/paper-logo';

// Delivery note (A4, always light) for pieces sent together: offices, each piece with its
// weights, totals, and signature boxes for sender, carrier and receiver.

export default function TransferNote() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const ids = (params.get('ids') ?? '').split(',').filter((x) => /^\d+$/.test(x));
  const printed = useRef(false);
  const q = useQuery({
    queryKey: ['stock', 'transfer-note', ids.join(',')],
    queryFn: () => Promise.all(ids.map(async (id) => (await api(`/bullion/stock/transfers/${id}`)).data)),
    enabled: ids.length > 0,
  });
  const ready = !!q.data;
  useEffect(() => {
    if (!ready || printed.current) return;
    printed.current = true;
    document.title = t('transfer.note');
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [ready, t]);
  if (!ids.length || q.isError) return <p className="p-8 text-paper-muted">{t('transfer.notFound')}</p>;
  if (!ready) return <Skeleton className="m-8 h-96" />;
  const rows = q.data;
  const first = rows[0];
  const sum = (k) => rows.reduce((s, r) => s + Number(r.stock[k] ?? 0), 0);
  return (
    <div className="light min-h-svh bg-[#f8f9ff] py-8 text-paper-ink print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 px-4 print:hidden">
        <Link to="/bullion/transfers" className="inline-flex items-center gap-1 text-sm text-paper-muted hover:underline">
          <ArrowLeft className="size-4" /> {t('transfer.title')}
        </Link>
        <Button onClick={() => window.print()}>
          <Printer /> {t('slip.print')}
        </Button>
      </div>
      <article className="mx-auto max-w-[210mm] space-y-6 bg-white p-10 text-[13px] text-paper-ink shadow-sm print:max-w-none print:p-0 print:shadow-none">
        <header className="flex items-start justify-between gap-6 border-b border-paper-line pb-4">
          <p className="flex items-center gap-2.5 text-lg font-semibold">
              <PaperLogo />
              {t('slip.company')}
            </p>
          <div className="text-right">
            <h1 className="text-xl font-semibold">{t('transfer.note')}</h1>
            <p className="text-paper-muted">
              {t('transfer.noteDate')}: {dateTime(first.moved_at)}
            </p>
          </div>
        </header>
        <div className="grid grid-cols-2 gap-4">
          <div className="rounded border border-paper-line p-3">
            <p className="text-paper-muted">{t('transfer.from')}</p>
            <p className="font-semibold">
              {first.from.name} ({first.from.code})
            </p>
          </div>
          <div className="rounded border border-paper-line p-3">
            <p className="text-paper-muted">{t('transfer.to')}</p>
            <p className="font-semibold">
              {first.to.name} ({first.to.code})
            </p>
          </div>
        </div>
        {first.remarks && <p>{first.remarks}</p>}
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-y border-paper-line text-left">
              <th className="py-2 pr-2 font-semibold">{t('transfer.piece')}</th>
              <th className="py-2 pr-2 font-semibold">{t('transfer.serial')}</th>
              <th className="py-2 pr-2 font-semibold">{t('transfer.type')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('transfer.gross')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('transfer.net')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('transfer.purity')}</th>
              <th className="py-2 text-right font-semibold">{t('transfer.fine')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-paper-line">
                <td className="py-1.5 pr-2">{r.stock.stock_code}</td>
                <td className="py-1.5 pr-2">{r.stock.serial_no ?? ''}</td>
                <td className="py-1.5 pr-2">{`${t(`stock.metals.${r.stock.metal}`)} · ${t(`stock.types.${r.stock.item_type}`)}`}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{r.stock.gross_weight_g != null ? grams(r.stock.gross_weight_g) : ''}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{grams(r.weight_g ?? r.stock.net_weight_g)}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{r.stock.purity_pct == null ? '' : pptText(r.stock.purity_pct)}</td>
                <td className="py-1.5 text-right tabular-nums">{grams(r.stock.fine_weight_g)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-paper-line font-semibold">
              <td className="py-2 pr-2" colSpan={3}>
                {t('transfer.totals')} · {t('transfer.pieces')}: {rows.length}
              </td>
              <td className="py-2 pr-2 text-right tabular-nums">{grams(sum('gross_weight_g'))}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{grams(rows.reduce((s, r) => s + Number(r.weight_g ?? 0), 0))}</td>
              <td />
              <td className="py-2 text-right tabular-nums">{grams(sum('fine_weight_g'))}</td>
            </tr>
          </tfoot>
        </table>
        <div className="grid grid-cols-3 gap-6 pt-12">
          {['sender', 'carrier', 'receiver'].map((k) => (
            <div key={k} className="border-t border-paper-line pt-2 text-paper-muted">
              {t(`transfer.${k}`)}
              {k === 'carrier' && first.carrier && (
                <p className="font-medium text-paper-ink">
                  {first.carrier.name}
                  {first.carrier.phone ? ` · ${first.carrier.phone}` : ''}
                </p>
              )}
            </div>
          ))}
        </div>
      </article>
    </div>
  );
}
