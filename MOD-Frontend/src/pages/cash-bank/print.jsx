import { useEffect, useRef } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { longDate, money } from '@/lib/format';
import { bookQuery } from './book';
import { PaperLogo } from '@/components/paper-logo';

// Printable cash / bank book (Stitch "MOD Gold — Report: cash and bank book"), A4, always light:
// one account's opening, approved payments with a running balance, totals and closing.

export default function CashBookPrint() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [params] = useSearchParams();
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const printed = useRef(false);
  const q = useQuery({ queryKey: ['cash', 'book', Number(id), { from, to }, 'print'], queryFn: async () => (await api(`/bullion/reports/cash-book?${bookQuery(id, from, to)}`)).data });
  useEffect(() => {
    if (!q.data || printed.current) return;
    printed.current = true;
    document.title = `${q.data.account.account_code} ${from} ${to}`;
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [q.data, from, to]);

  if (q.isError) return <p className="p-8 text-paper-muted">{t('cash.notFound')}</p>;
  if (!q.data) return <Skeleton className="m-8 h-96" />;
  const b = q.data;
  const c = b.account.currency_code;
  return (
    <div className="light min-h-svh bg-[#f8f9ff] py-8 text-paper-ink print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 px-4 print:hidden">
        <Link to="/bullion/cash-bank" className="inline-flex items-center gap-1 text-sm text-paper-muted hover:underline">
          <ArrowLeft className="size-4" /> {t('nav.cash-bank')}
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
              {b.account.name} ({b.account.account_code})
            </p>
          </div>
          <div className="text-right">
            <h1 className="text-xl font-semibold">{t('cash.book')}</h1>
            <p className="text-paper-muted">
              {from ? longDate(`${from}T12:00:00`) : '…'} – {to ? longDate(`${to}T12:00:00`) : '…'}
            </p>
          </div>
        </header>
        <dl className="grid grid-cols-4 gap-4">
          {[
            ['cash.openingRow', b.opening],
            ['cash.totalIn', b.totals.money_in],
            ['cash.totalOut', b.totals.money_out],
            ['cash.closingRow', b.closing],
          ].map(([k, v]) => (
            <div key={k} className="rounded border border-paper-line p-3">
              <dt className="text-paper-muted">{t(k)}</dt>
              <dd className="font-semibold tabular-nums">{money(v, c)}</dd>
            </div>
          ))}
        </dl>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-y border-paper-line text-left">
              <th className="py-2 pr-2 font-semibold">{t('fixing.date')}</th>
              <th className="py-2 pr-2 font-semibold">{t('cash.payment')}</th>
              <th className="py-2 pr-2 font-semibold">{t('invoices.party')}</th>
              <th className="py-2 pr-2 font-semibold">{t('payments.reference')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('cash.in')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('cash.out')}</th>
              <th className="py-2 text-right font-semibold">{t('cash.balance')}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-paper-line text-paper-muted">
              <td className="py-1.5 pr-2" colSpan={6}>
                {t('cash.openingRow')}
              </td>
              <td className="py-1.5 text-right tabular-nums">{money(b.opening, c)}</td>
            </tr>
            {b.rows.map((r) => (
              <tr key={r.payment_id} className="border-b border-paper-line">
                <td className="py-1.5 pr-2 whitespace-nowrap">{longDate(r.paid_at)}</td>
                <td className="py-1.5 pr-2">{r.payment_no}</td>
                <td className="py-1.5 pr-2">{r.party ?? '—'}</td>
                <td className="py-1.5 pr-2">{r.reference_no ?? '—'}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{r.money_in == null ? '—' : money(r.money_in, c)}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{r.money_out == null ? '—' : money(r.money_out, c)}</td>
                <td className="py-1.5 text-right tabular-nums">{money(r.balance, c)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-paper-line font-semibold">
              <td className="py-2 pr-2" colSpan={4}>
                {t('cash.closingRow')}
              </td>
              <td className="py-2 pr-2 text-right tabular-nums">{money(b.totals.money_in, c)}</td>
              <td className="py-2 pr-2 text-right tabular-nums">{money(b.totals.money_out, c)}</td>
              <td className="py-2 text-right tabular-nums">{money(b.closing, c)}</td>
            </tr>
          </tfoot>
        </table>
        <p className="text-paper-muted">{t('cash.approvedOnly')}</p>
      </article>
    </div>
  );
}
