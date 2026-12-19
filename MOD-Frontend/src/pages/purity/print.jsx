import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import i18n from 'i18next';
import { ArrowLeft, FileText, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { PaperLogo } from '@/components/paper-logo';
import { ppt } from '@/lib/format';

// Printable purity report (B15), A4, always light and always in French (the ledger's "Purity
// Analysis Report"), laid out like Stitch "MOD Gold — Print lab report". While bars are
// incomplete it shows provisional purity and pure weight. The bars' certificate pages are a
// separate PDF (button above the page), printed after the report.

const fr = (n, d = 3) => (n == null || n === '' ? '—' : Number(n).toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: d }));
const frDate = (v) => new Date(v).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });

export default function PurityPrint() {
  const t = i18n.getFixedT('fr');
  const { id } = useParams();
  const printed = useRef(false);
  const q = useQuery({ queryKey: ['purity', 'one', id], queryFn: async () => (await api(`/bullion/lab/purity-reports/${id}`)).data });

  useEffect(() => {
    if (!q.data || printed.current) return;
    printed.current = true;
    document.title = q.data.report_no;
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [q.data]);

  if (q.isPending) return <Skeleton className="m-8 h-96" />;
  if (q.isError) return <p className="p-8 text-paper-muted">{t('purity.notFound')}</p>;
  const r = q.data;
  const office = r.location ?? {};
  const prov = !r.complete;
  const hasCerts = r.items.some((b) => b.lab?.certificate_attachment_id && b.lab?.certificate_page);

  return (
    <div className="min-h-svh bg-[#f8f9ff] py-8 print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 px-4 print:hidden">
        <Link to={`/bullion/lab/purity/${r.id}`} className="inline-flex items-center gap-1 text-sm text-paper-muted hover:underline">
          <ArrowLeft className="size-4" /> {r.report_no}
        </Link>
        <div className="flex gap-2">
          {hasCerts && (
            <Button variant="outline" asChild>
              <a href={`/api/bullion/lab/purity-reports/${r.id}/certificates`} target="_blank" rel="noreferrer">
                <FileText /> {t('purity.certificates')}
              </a>
            </Button>
          )}
          <Button onClick={() => window.print()}>
            <Printer /> {t('slip.print')}
          </Button>
        </div>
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
            <h1 className="text-xl font-semibold">{t('purity.printTitle')}</h1>
            <p className="font-mono">{r.report_no}</p>
            <p className="text-paper-muted">{frDate(r.report_date)}</p>
          </div>
        </header>

        <dl className="grid grid-cols-2 gap-x-8 gap-y-2">
          <div>
            <dt className="text-paper-muted">{t('invoices.customer')}</dt>
            <dd className="font-medium">
              {r.party.name} ({r.party.party_code})
            </dd>
          </div>
          <div>
            <dt className="text-paper-muted">{t('reception.metal')}</dt>
            <dd className="font-medium">{t(`metal.${r.metal}`)}</dd>
          </div>
          {prov && (
            <div className="col-span-2">
              <dd className="font-medium text-paper-warn">{t('purity.printProvisional')}</dd>
            </div>
          )}
        </dl>

        <table className="w-full border-collapse">
          <thead>
            <tr className="border-y border-paper-line text-left">
              <th className="py-2 pr-2 font-semibold">{t('bars.refCol')}</th>
              <th className="py-2 pr-2 font-semibold">{t('lots.labRef')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('purity.buyerWeight')} (g)</th>
              <th className="py-2 pr-2 text-right font-semibold">{t(prov ? 'purity.provisionalPurity' : 'purity.purity')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t(prov ? 'purity.provisionalPure' : 'bars.pure')} (g)</th>
              <th className="py-2 text-right font-semibold">{t('purity.ounces')}</th>
            </tr>
          </thead>
          <tbody>
            {r.items.map((b) => {
              const purity = b.purity_pct ?? (prov ? b.provisional.purity_pct : null);
              const pure = b.pure_weight_g ?? (prov ? b.provisional.pure_weight_g : null);
              return (
                <tr key={b.id} className="border-b border-paper-line">
                  <td className="py-1.5 pr-2">
                    {b.reception.reception_no} · {t('bars.ref', { n: b.piece.line_no })}
                  </td>
                  <td className="py-1.5 pr-2">{b.lab?.lab_ref ?? '—'}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{b.buyer_weight_g ? fr(b.buyer_weight_g) : t('purity.pending')}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{purity == null ? '—' : `${fr(ppt(purity), 2)} ‰`}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{fr(pure)}</td>
                  <td className="py-1.5 text-right tabular-nums">{b.ounces ? fr(b.ounces) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-paper-line font-semibold">
              <td className="py-2 pr-2" colSpan={2}>
                {t('purity.barCount', { count: r.items.length })}
              </td>
              <td className="py-2 pr-2 text-right tabular-nums">{fr(r.totals.buyer_weight_g)}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{r.totals.purity_pct ? `${fr(ppt(r.totals.purity_pct), 2)} ‰` : '—'}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{fr(prov ? r.totals.provisional_pure_weight_g : r.totals.pure_weight_g)}</td>
              <td className="py-2 text-right tabular-nums">{prov ? '—' : fr(r.totals.ounces)}</td>
            </tr>
          </tfoot>
        </table>

        <p className="text-paper-muted">{t('purity.printNote', { oz: r.totals.ounce_g ? Number(r.totals.ounce_g).toString() : '31.1034768' })}</p>
        {r.remarks && (
          <p>
            <span className="text-paper-muted">{t('reception.remarks')} :</span> {r.remarks}
          </p>
        )}

        <div className="grid grid-cols-2 gap-10 pt-10">
          {['purity.signIssued', 'purity.signCustomer'].map((k) => (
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
