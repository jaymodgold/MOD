import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { grams, longDate, money, rateText } from '@/lib/format';
import { pct } from './roles';
import { PaperLogo } from '@/components/paper-logo';

// Printable swap statement (Stitch "MOD Gold — Print swap statement"), A4, always light: a party's
// approved swap charges for a metal and period, oldest first, with totals per currency.

async function allCharges(q) {
  const out = [];
  for (let page = 1; ; page += 1) {
    const res = await api(`/bullion/swap/charges?${new URLSearchParams({ ...q, status: 'approved', page: String(page), page_size: '200' })}`);
    out.push(...res.data);
    if (out.length >= res.total || !res.data.length) return out;
  }
}

export default function SwapStatement() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const printed = useRef(false);
  const q = { party_id: params.get('party') ?? '', metal: params.get('metal') ?? 'gold', from: params.get('from') ?? '', to: params.get('to') ?? '' };
  const party = useQuery({ queryKey: ['parties', 'one', q.party_id], queryFn: async () => (await api(`/parties/${q.party_id}`)).data, enabled: !!q.party_id });
  const charges = useQuery({ queryKey: ['swap', 'statement', q], queryFn: () => allCharges(q), enabled: !!q.party_id });
  const ready = party.data && charges.data;
  useEffect(() => {
    if (!ready || printed.current) return;
    printed.current = true;
    document.title = `${t('swap.statement')} ${party.data.party_code}`;
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [ready, party.data, t]);

  if (party.isError || charges.isError || !q.party_id) return <p className="p-8 text-paper-muted">{t('swap.statementError')}</p>;
  if (!ready) return <Skeleton className="m-8 h-96" />;
  const p = party.data;
  const rows = [...charges.data].sort((a, b) => a.swap_date.localeCompare(b.swap_date) || a.id - b.id);
  const byCurrency = Object.entries(rows.reduce((a, c) => ({ ...a, [c.currency_code]: (a[c.currency_code] ?? 0) + Number(c.amount) }), {}));
  const totalG = rows.reduce((a, c) => a + Number(c.unfixed_weight_g), 0);
  const office = user?.location;

  return (
    <div className="light min-h-svh bg-[#f8f9ff] py-8 text-paper-ink print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 px-4 print:hidden">
        <Link to="/bullion/swap" className="inline-flex items-center gap-1 text-sm text-paper-muted hover:underline">
          <ArrowLeft className="size-4" /> {t('nav.swap')}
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
            {office && <p>{office.name} ({office.code})</p>}
          </div>
          <div className="text-right">
            <h1 className="text-xl font-semibold">{t('swap.statement')}</h1>
            <p className="text-paper-muted">{t(`metal.${q.metal}`)}</p>
          </div>
        </header>
        <dl className="grid grid-cols-3 gap-x-8 gap-y-2">
          <div>
            <dt className="text-paper-muted">{t('invoices.party')}</dt>
            <dd className="font-medium">
              {p.name} ({p.party_code})
            </dd>
          </div>
          <div>
            <dt className="text-paper-muted">{t('swap.period')}</dt>
            <dd className="font-medium">
              {longDate(`${q.from}T12:00:00`)} – {longDate(`${q.to}T12:00:00`)}
            </dd>
          </div>
          <div>
            <dt className="text-paper-muted">{t('fixing.currency')}</dt>
            <dd className="font-medium">{byCurrency.map(([c]) => c).join(', ') || '—'}</dd>
          </div>
        </dl>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-y border-paper-line text-left">
              <th className="py-2 pr-2 font-semibold">{t('fixing.date')}</th>
              <th className="py-2 pr-2 font-semibold">{t('swap.invoiceOrNet')}</th>
              <th className="py-2 pr-2 font-semibold">{t('swap.side')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('swap.grams')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('swap.ratePerGram')}</th>
              <th className="py-2 pr-2 text-right font-semibold">%</th>
              <th className="py-2 text-right font-semibold">{t('payments.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id} className="border-b border-paper-line">
                <td className="py-1.5 pr-2 whitespace-nowrap">{longDate(c.swap_date)}</td>
                <td className="py-1.5 pr-2">{c.bullion_invoice?.invoice_no ?? t('swap.bases.net_position')}</td>
                <td className="py-1.5 pr-2">{t(`swap.sides.${c.position}`)}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{grams(c.unfixed_weight_g)} g</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{rateText(c.rate_per_g, c.currency_code)}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{pct(c.swap_pct)}</td>
                <td className="py-1.5 text-right tabular-nums">{money(c.amount, c.currency_code)}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={7} className="py-6 text-center text-paper-muted">
                  {t('swap.noCharges')}
                </td>
              </tr>
            )}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="border-t border-paper-line font-semibold">
                <td className="py-2 pr-2" colSpan={3}>
                  {t('invoices.total')}
                </td>
                <td className="py-2 pr-2 text-right tabular-nums">{grams(totalG)} g</td>
                <td colSpan={2} />
                <td className="py-2 text-right tabular-nums">{byCurrency.map(([c, v]) => money(v, c)).join(' · ')}</td>
              </tr>
            </tfoot>
          )}
        </table>
        <p className="text-paper-muted">{t('swap.formula')}</p>
        <div className="grid grid-cols-2 gap-10 pt-12">
          {[t('swap.authorised'), t('swap.acknowledged')].map((k) => (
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
