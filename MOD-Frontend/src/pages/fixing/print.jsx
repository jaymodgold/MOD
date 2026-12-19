import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { dateTime, grams, longDate, money, rateText } from '@/lib/format';
import { mulRound } from '@/lib/exact';
import { currencyPlaces } from '@/lib/format';
import { PaperLogo } from '@/components/paper-logo';

// Printable price fixing confirmation (Stitch "MOD Gold — Print fixing confirmation"), A4,
// outside the app layout, always light. Signed by MOD and by the party.

export default function FixingConfirmation() {
  const { t } = useTranslation();
  const { id } = useParams();
  const printed = useRef(false);
  const q = useQuery({ queryKey: ['fixings', 'one', id], queryFn: async () => (await api(`/bullion/fixings/${id}`)).data });
  useEffect(() => {
    if (!q.data || printed.current) return;
    printed.current = true;
    document.title = q.data.fixing_no;
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [q.data]);

  if (q.isPending) return <Skeleton className="m-8 h-96" />;
  if (q.isError) return <p className="p-8 text-paper-muted">{t('fixing.notFound')}</p>;
  const f = q.data;
  const c = f.currency_code;
  const office = f.location;
  const address = [office.address, office.city, office.country].filter(Boolean).join(', ');
  const free = Number(f.free_weight_g);
  const rate = Number(f.rate_per_g);
  const facts = [
    [t('invoices.party'), `${f.party.name} (${f.party.party_code})`],
    [t('fixing.side'), t(`fixing.sidesLong.${f.fixing_type}`)],
    [t('reception.metal'), t(`metal.${f.metal}`)],
    [t('fixing.weight'), `${grams(f.weight_g)} g`],
    [t('fixing.rate'), rateText(f.rate_per_g, c)],
    ...(f.weight_type ? [[t('fixing.rateWeight'), `${rateText(f.rate_typed, c)} / ${f.weight_type.name} (${grams(f.rate_weight_g)} g)`]] : []),
    [t('fixing.currency'), c],
  ];

  return (
    <div className="light min-h-svh bg-[#f8f9ff] py-8 text-paper-ink print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 px-4 print:hidden">
        <Link to={`/bullion/fixing/${f.id}`} className="inline-flex items-center gap-1 text-sm text-paper-muted hover:underline">
          <ArrowLeft className="size-4" /> {f.fixing_no}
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
            <p>{office.name} ({office.code})</p>
            {address && <p className="text-paper-muted">{address}</p>}
            {office.phone && <p className="text-paper-muted">{office.phone}</p>}
          </div>
          <div className="text-right">
            <h1 className="text-xl font-semibold">{t('fixing.confirmation')}</h1>
            <p className="font-mono">{f.fixing_no}</p>
            <p className="text-paper-muted">{dateTime(f.fixed_at)}</p>
            {!['open', 'partly_allocated', 'allocated'].includes(f.status) && <p className="mt-1 font-semibold text-paper-error uppercase">{t(`fixing.status.${f.status}`)}</p>}
          </div>
        </header>

        <dl className="grid grid-cols-3 gap-x-8 gap-y-3">
          {facts.map(([k, val]) => (
            <div key={k}>
              <dt className="text-paper-muted">{k}</dt>
              <dd className="font-medium">{val}</dd>
            </div>
          ))}
        </dl>
        <div className="rounded border border-paper-line p-4">
          <p className="text-paper-muted">{t('fixing.totalAmount')}</p>
          <p className="text-2xl font-semibold tabular-nums">{money(f.amount, c)}</p>
        </div>

        {f.allocations.length > 0 && (
          <>
          <h2 className="font-semibold">{t('fixing.invoicesAllocated')}</h2>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-y border-paper-line text-left">
                <th className="py-2 pr-2 font-semibold">{t('slip.invoiceNumber')}</th>
                <th className="py-2 pr-2 font-semibold">{t('invoices.date')}</th>
                <th className="py-2 pr-2 text-right font-semibold">{t('fixing.fineG')}</th>
                <th className="py-2 pr-2 text-right font-semibold">{t('fixing.thisG')}</th>
                <th className="py-2 pr-2 text-right font-semibold">{t('fixing.unfixedAfter')}</th>
                <th className="py-2 text-right font-semibold">{t('payments.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {f.allocations.map((a) => (
                <tr key={a.id} className="border-b border-paper-line">
                  <td className="py-1.5 pr-2">{a.invoice.invoice_no}</td>
                  <td className="py-1.5 pr-2">{longDate(a.invoice.invoice_date)}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{a.invoice.total_fine_weight_g == null ? '—' : `${grams(a.invoice.total_fine_weight_g)} g`}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{grams(a.weight_g)} g</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">
                    {a.invoice.total_fine_weight_g == null ? '—' : `${grams(Math.max(0, Number(a.invoice.total_fine_weight_g) - Number(a.invoice.fixed_weight_g ?? 0)))} g`}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{a.amount == null ? '—' : money(a.amount, c)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </>
        )}
        <p className="text-paper-muted tabular-nums">
          {t('fixing.printLine', {
            a: `${grams(f.allocated_weight_g ?? 0)} g`,
            o: `${grams(free)} g (${money(mulRound(free, rate, currencyPlaces(c)), c)})`,
            w: `${grams(f.weight_g)} g (${money(f.amount, c)})`,
          })}
        </p>
        {f.remarks && (
          <p>
            <span className="text-paper-muted">{t('reception.remarks')}:</span> {f.remarks}
          </p>
        )}

        <div className="grid grid-cols-2 gap-10 pt-12">
          {[t('fixing.forCompany', { name: t('slip.company') }), t('fixing.forCompany', { name: f.party.name })].map((k) => (
            <div key={k} className="border-t border-paper-line pt-2">
              <p className="font-medium">{k}</p>
              <p className="text-paper-muted">{t('fixing.signLine')}</p>
            </div>
          ))}
        </div>
      </article>
    </div>
  );
}
