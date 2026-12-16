import { useEffect, useRef } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { grams, longDate, money } from '@/lib/format';
import { PaperLogo } from '@/components/paper-logo';

// Printable party / agent statement (A4, always light): opening and closing balances per currency
// and metal, each entry with its document number and running balance, signatures. Positive
// balance: they owe us; negative: we owe them.

const owe = (t, v) => (v > 0 ? t('parties.theyOwe') : v < 0 ? t('parties.weOwe') : t('parties.settled'));

function Totals({ label, snap }) {
  const { t } = useTranslation();
  const money_ = Object.entries(snap?.money ?? {});
  const metal = Object.entries(snap?.metal ?? {});
  return (
    <div className="rounded border border-paper-line p-3">
      <p className="text-paper-muted">{label}</p>
      {[...money_.map(([c, v]) => [money(Math.abs(v), c), Number(v)]), ...metal.map(([m, v]) => [`${grams(Math.abs(v))} g ${t(`metal.${m}`)}`, Number(v)])].map(([txt, v]) => (
        <p key={txt} className="font-semibold tabular-nums">
          {txt} <span className="text-xs font-normal text-paper-muted">{owe(t, v)}</span>
        </p>
      ))}
      {!money_.length && !metal.length && <p className="font-semibold">{t('parties.settled')}</p>}
    </div>
  );
}

export default function LedgerStatementPrint() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { kind, id } = useParams();
  const [params] = useSearchParams();
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const printed = useRef(false);
  const party = kind === 'party';
  const who = useQuery({ queryKey: [party ? 'parties' : 'agents', 'one', id], queryFn: async () => (await api(`/${party ? 'parties' : 'agents'}/${id}`)).data });
  const st = useQuery({
    queryKey: ['ledger', 'statement', kind, Number(id), { from, to }, 'print'],
    queryFn: async () => {
      const q = new URLSearchParams({ [party ? 'party_id' : 'agent_id']: id });
      if (from) q.set('from', new Date(`${from}T00:00:00`).toISOString());
      if (to) q.set('to', new Date(`${to}T23:59:59.999`).toISOString());
      return (await api(`/bullion/ledger/statement?${q}`)).data;
    },
  });
  const ready = who.data && st.data;
  useEffect(() => {
    if (!ready || printed.current) return;
    printed.current = true;
    document.title = `${t('ledger.statement')} ${who.data.party_code ?? who.data.agent_code}`;
    const timer = setTimeout(() => window.print(), 300);
    return () => clearTimeout(timer);
  }, [ready, who.data, t]);

  if (who.isError || st.isError) return <p className="p-8 text-paper-muted">{t('ledger.notFound')}</p>;
  if (!ready) return <Skeleton className="m-8 h-96" />;
  const w = who.data;
  const b = st.data;
  const side = (d, c) => (d ? Number(d) : c ? -Number(c) : null);
  return (
    <div className="light min-h-svh bg-[#f8f9ff] py-8 text-paper-ink print:bg-white print:py-0" style={{ colorScheme: 'light' }}>
      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-2 px-4 print:hidden">
        <Link to="/bullion/ledger" className="inline-flex items-center gap-1 text-sm text-paper-muted hover:underline">
          <ArrowLeft className="size-4" /> {t('nav.ledger')}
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
            {user?.location && (
              <p>
                {user.location.name} ({user.location.code})
              </p>
            )}
          </div>
          <div className="text-right">
            <h1 className="text-xl font-semibold">{t('ledger.statement')}</h1>
            <p className="text-paper-muted">
              {from ? longDate(`${from}T12:00:00`) : '…'} – {to ? longDate(`${to}T12:00:00`) : '…'}
            </p>
          </div>
        </header>
        <p>
          <span className="text-paper-muted">{party ? t('invoices.party') : t('parties.agent')}:</span>{' '}
          <span className="font-medium">
            {w.name} ({w.party_code ?? w.agent_code})
          </span>
          {w.address && <span className="text-paper-muted"> · {[w.address, w.city, w.country].filter(Boolean).join(', ')}</span>}
        </p>
        <div className="grid grid-cols-2 gap-4">
          <Totals label={t('ledger.openingOn', { d: from ? longDate(`${from}T12:00:00`) : '' })} snap={b.opening} />
          <Totals label={t('ledger.closingOn', { d: to ? longDate(`${to}T12:00:00`) : '' })} snap={b.closing} />
        </div>
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-y border-paper-line text-left">
              <th className="py-2 pr-2 font-semibold">{t('fixing.date')}</th>
              <th className="py-2 pr-2 font-semibold">{t('ledger.document')}</th>
              <th className="py-2 pr-2 text-right font-semibold">{t('ledger.money')}</th>
              {party && <th className="py-2 pr-2 text-right font-semibold">{t('ledger.metalCol')}</th>}
              <th className="py-2 pr-2 text-right font-semibold">{t('ledger.moneyBalance')}</th>
              {party && <th className="py-2 text-right font-semibold">{t('ledger.metalBalanceCol')}</th>}
            </tr>
          </thead>
          <tbody>
            {b.rows.map((r) => {
              const m = side(r.money_debit, r.money_credit);
              const g = side(r.metal_debit_g, r.metal_credit_g);
              return (
                <tr key={r.id} className="border-b border-paper-line">
                  <td className="py-1.5 pr-2 whitespace-nowrap">{longDate(r.entry_date)}</td>
                  <td className="py-1.5 pr-2">
                    {t(`parties.source.${r.source_type}`, { defaultValue: r.source_type })} {r.number ?? r.remarks ?? ''}
                  </td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">{m == null ? '' : money(m, r.currency_code)}</td>
                  {party && <td className="py-1.5 pr-2 text-right tabular-nums">{g == null ? '' : `${grams(g)} g ${t(`metal.${r.metal}`)}`}</td>}
                  <td className="py-1.5 pr-2 text-right tabular-nums">{r.currency_code ? money(r.balance.money[r.currency_code], r.currency_code) : ''}</td>
                  {party && <td className="py-1.5 text-right tabular-nums">{r.metal ? `${grams(r.balance.metal[r.metal])} g` : ''}</td>}
                </tr>
              );
            })}
            {!b.rows.length && (
              <tr>
                <td colSpan={6} className="py-6 text-center text-paper-muted">
                  {t('parties.noEntries')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <p className="text-paper-muted">{t('ledger.signHint')}</p>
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
