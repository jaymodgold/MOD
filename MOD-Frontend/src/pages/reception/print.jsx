import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { dateTime, grams } from '@/lib/format';
import { PaperLogo } from '@/components/paper-logo';

// Printable reception slip (Stitch "MOD Gold — Print reception slip"), A4, outside the app
// layout. Opens the browser's print dialog once loaded; "Save as PDF" works from there. Always
// light, whatever the app theme, so it prints the same.

const k = (v) => (v == null ? '—' : `${Number(v)} K`);
const g = (v) => (v == null ? '—' : grams(v));

export default function ReceptionSlip() {
  const { t } = useTranslation();
  const { id } = useParams();
  const printed = useRef(false);
  const q = useQuery({ queryKey: ['receptions', 'one', id], queryFn: async () => (await api(`/bullion/receptions/${id}`)).data });

  useEffect(() => {
    if (!q.data || printed.current) return;
    printed.current = true;
    document.title = q.data.reception_no;
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [q.data]);

  if (q.isPending) return <Skeleton className="m-8 h-96" />;
  if (q.isError) return <p className="p-8 text-paper-muted">{t('reception.notFound')}</p>;
  const r = q.data;
  const items = r.items.filter((i) => i.status !== 'returned' || r.status === 'cancelled');
  const sum = (f) => items.reduce((a, i) => a + Number(f(i) ?? 0), 0);
  const office = r.location;
  const address = [office.address, office.city, office.country].filter(Boolean).join(', ');

  return (
    <div className="light min-h-svh bg-[#f8f9ff] py-8 text-paper-ink print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 px-4 print:hidden">
        <Link to={`/bullion/reception/${r.id}`} className="inline-flex items-center gap-1 text-sm text-paper-muted hover:underline">
          <ArrowLeft className="size-4" /> {r.reception_no}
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
            <p>
              {office.name} ({office.code})
            </p>
            {address && <p className="text-paper-muted">{address}</p>}
            {office.phone && <p className="text-paper-muted">{office.phone}</p>}
          </div>
          <div className="text-right">
            <h1 className="text-xl font-semibold">{t('slip.title')}</h1>
            <p className="font-mono">{r.reception_no}</p>
            <p className="text-paper-muted">{dateTime(r.received_at)}</p>
            {r.status === 'cancelled' && <p className="mt-1 font-semibold text-paper-error uppercase">{t('reception.status.cancelled')}</p>}
          </div>
        </header>

        <dl className="grid grid-cols-2 gap-x-8 gap-y-2">
          <div>
            <dt className="text-paper-muted">{t('reception.supplier')}</dt>
            <dd className="font-medium">
              {r.party.name} ({r.party.party_code})
            </dd>
          </div>
          <div>
            <dt className="text-paper-muted">
              {t('reception.metal')} / {t('reception.entryType')}
            </dt>
            <dd className="font-medium">
              {t(`metal.${r.metal}`)} / {t(`reception.entry.${r.entry_type}`)}
            </dd>
          </div>
          <div>
            <dt className="text-paper-muted">{t('reception.deliveredBy')}</dt>
            <dd className="font-medium">{[r.delivered_by_name, r.delivered_by_phone && `(${r.delivered_by_phone})`].filter(Boolean).join(' ') || '—'}</dd>
          </div>
          <div>
            <dt className="text-paper-muted">{t('parties.agent')}</dt>
            <dd className="font-medium">{r.agent ? `${r.agent.name} (${r.agent.agent_code})` : t('parties.direct')}</dd>
          </div>
          {r.agreed_purity_ppt != null && (
            <div>
              <dt className="text-paper-muted">{t('bars.agreedPurity')}</dt>
              <dd className="font-medium">{Number(r.agreed_purity_ppt)} ‰</dd>
            </div>
          )}
        </dl>

        <table className="w-full border-collapse">
          <thead>
            <tr className="border-y border-paper-line text-left">
              <th className="py-2 pr-2 font-semibold">{t('bars.refCol')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('bars.weight')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('bars.karat')}</th>
              <th className="py-2 text-right font-semibold">{t('bars.pure')}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="border-b border-paper-line align-top">
                <td className="py-1.5 pr-2">{t('bars.ref', { n: i.line_no })}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{g(i.declared_gross_weight_g)}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{k(i.declared_karat)}</td>
                <td className="py-1.5 text-right tabular-nums">{g(i.declared_fine_weight_g)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-paper-line font-semibold">
              <td className="py-2">{t('bars.total', { count: items.length })}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{grams(sum((i) => i.declared_gross_weight_g))}</td>
              <td className="py-2 pr-2 text-right">{r.agreed_karat == null ? '' : k(r.agreed_karat)}</td>
              <td className="py-2 text-right tabular-nums">{grams(sum((i) => i.declared_fine_weight_g))}</td>
            </tr>
          </tfoot>
        </table>

        {r.remarks && (
          <p>
            <span className="text-paper-muted">{t('reception.remarks')}:</span> {r.remarks}
          </p>
        )}
        <p className="rounded border border-paper-line bg-paper-tint p-3 text-paper-muted">{t('slip.note')}</p>

        <div className="grid grid-cols-2 gap-10 pt-10">
          {['supplierSign', 'receivedSign'].map((k) => (
            <div key={k} className="space-y-8">
              <p className="font-medium">{t(`slip.${k}`)}</p>
              <p className="border-t border-paper-line pt-1 text-paper-muted">{t('slip.nameDate')}</p>
            </div>
          ))}
        </div>
      </article>
    </div>
  );
}
