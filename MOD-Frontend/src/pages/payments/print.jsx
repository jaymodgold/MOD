import { useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { dateTime, grams, longDate, money } from '@/lib/format';
import { PaperLogo } from '@/components/paper-logo';

// Printable payment receipt / voucher (Stitch "MOD Gold — Print payment receipt"), A4, outside
// the app layout, always light. Opens the browser's print dialog once loaded.

export default function PaymentReceipt() {
  const { t } = useTranslation();
  const { id } = useParams();
  const printed = useRef(false);
  const q = useQuery({ queryKey: ['payments', 'one', id], queryFn: async () => (await api(`/bullion/payments/${id}`)).data });
  useEffect(() => {
    if (!q.data || printed.current) return;
    printed.current = true;
    document.title = q.data.payment_no;
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [q.data]);

  if (q.isPending) return <Skeleton className="m-8 h-96" />;
  if (q.isError) return <p className="p-8 text-paper-muted">{t('payments.notFound')}</p>;
  const p = q.data;
  const metal = p.method === 'metal';
  const office = p.location;
  const address = [office.address, office.city, office.country].filter(Boolean).join(', ');
  const amt = (x, c = p.currency_code) => (metal ? `${grams(x)} g` : money(x, c));
  const total = metal ? p.metal_fine_weight_g : p.amount;
  const left = metal ? p.unallocated_weight_g : p.unallocated_amount;
  const who = p.party ? `${p.party.name} (${p.party.party_code})` : `${p.agent?.name} (${p.agent?.agent_code})`;

  return (
    <div className="light min-h-svh bg-[#f8f9ff] py-8 text-paper-ink print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 px-4 print:hidden">
        <Link to={`/bullion/payments/${p.id}`} className="inline-flex items-center gap-1 text-sm text-paper-muted hover:underline">
          <ArrowLeft className="size-4" /> {p.payment_no}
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
            <h1 className="text-xl font-semibold">{p.direction === 'in' ? t('payments.receiptIn') : t('payments.receiptOut')}</h1>
            <p className="font-mono">{p.payment_no}</p>
            <p className="text-paper-muted">{dateTime(p.paid_at)}</p>
            {p.status !== 'approved' && <p className="mt-1 font-semibold text-paper-error uppercase">{t(`payments.status.${p.status}`)}</p>}
          </div>
        </header>

        <dl className="grid grid-cols-2 gap-x-8 gap-y-2">
          <div>
            <dt className="text-paper-muted">{p.direction === 'in' ? t('payments.receivedFrom') : t('payments.paidTo')}</dt>
            <dd className="font-medium">{who}</dd>
          </div>
          <div>
            <dt className="text-paper-muted">{t('payments.method')}</dt>
            <dd className="font-medium">{t(`payments.methods.${p.method}`)}</dd>
          </div>
          <div>
            <dt className="text-paper-muted">{metal ? t('reception.metal') : t('payments.account')}</dt>
            <dd className="font-medium">{metal ? t(`metal.${p.metal}`) : p.account?.name}</dd>
          </div>
          <div>
            <dt className="text-paper-muted">{t('payments.reference')}</dt>
            <dd className="font-medium">{p.reference_no || '—'}</dd>
          </div>
        </dl>

        <div className="rounded border border-paper-line p-4">
          <p className="text-paper-muted">{t('payments.amount')}</p>
          <p className="text-2xl font-semibold tabular-nums">{amt(total)}</p>
        </div>

        {p.allocations?.length > 0 && (
          <>
          <h2 className="font-semibold">{t('payments.allocations')}</h2>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-y border-paper-line text-left">
                <th className="py-2 pr-2 font-semibold">{t('slip.invoiceNumber')}</th>
                <th className="py-2 pr-2 font-semibold">{t('invoices.date')}</th>
                <th className="py-2 pr-2 text-right font-semibold">{t('payments.invoiceTotal')}</th>
                <th className="py-2 pr-2 text-right font-semibold">{t('payments.thisPayment')}</th>
                <th className="py-2 text-right font-semibold">{t('payments.balanceRemaining')}</th>
              </tr>
            </thead>
            <tbody>
              {p.allocations.map((a) => (
                <tr key={a.id} className="border-b border-paper-line">
                  <td className="py-1.5 pr-2">{a.invoice.invoice_no}</td>
                  <td className="py-1.5 pr-2">{a.invoice.invoice_date ? longDate(a.invoice.invoice_date) : '—'}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{a.invoice.total_amount == null ? '—' : money(a.invoice.total_amount, a.invoice.currency_code)}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{metal ? `${grams(a.weight_g)} g` : money(a.amount, p.currency_code)}</td>
                  <td className="py-1.5 text-right tabular-nums">
                    {a.invoice.total_amount == null ? '—' : money(Number(a.invoice.total_amount) - Number(a.invoice.paid_amount ?? 0), a.invoice.currency_code)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </>
        )}
        {p.party && (
          <p className="text-paper-muted tabular-nums">
            {t('payments.receiptLine', { alloc: amt(Number(total) - Number(left ?? 0)), advance: amt(left ?? 0), total: amt(total) })}
          </p>
        )}
        {p.remarks && (
          <p>
            <span className="text-paper-muted">{t('reception.remarks')}:</span> {p.remarks}
          </p>
        )}

        <div className="grid grid-cols-3 gap-6 pt-12">
          {['preparedBy', 'approvedBy', 'receivedBy'].map((k) => (
            <div key={k} className="border-t border-paper-line pt-2 text-paper-muted">
              {t(`payments.${k}`)}
              {k === 'preparedBy' && p.created_by && <p className="text-paper-ink">{p.created_by.first_name} {p.created_by.last_name}</p>}
            </div>
          ))}
        </div>
      </article>
    </div>
  );
}
