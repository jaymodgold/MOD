import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Building2, Download, Pencil, Plus, Printer } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { longDate, money, shortDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PageHeader } from '../setup/common';
import { AccountDialog } from './account-dialog';
import { bookQuery, thisMonth } from './book';

// Cash & bank (Stitch "MOD Gold — Cash and bank"): account cards by office with the current
// balance; the chosen account's statement below — opening, approved payments in and out with a
// running balance, totals and closing — printable and downloadable (CSV for Excel).

const MANAGE = 'bullion.accounts.manage';

function Statement({ account }) {
  const { t } = useTranslation();
  const [period, setPeriod] = useState(() => thisMonth());
  const valid = period.from && period.to && period.from <= period.to;
  const q = useQuery({
    queryKey: ['cash', 'book', account.id, period],
    queryFn: async () => (await api(`/bullion/reports/cash-book?${bookQuery(account.id, period.from, period.to)}`)).data,
    enabled: valid,
  });
  const c = account.currency_code;
  const b = q.data;
  const set = (k) => (e) => setPeriod({ ...period, [k]: e.target.value });
  return (
    <section className="space-y-4" aria-label={t('cash.statementOf', { name: account.name })}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-lg font-semibold">{t('cash.statementOf', { name: account.name })}</h2>
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">{t('swap.from')}</span>
            <Input type="date" value={period.from} onChange={set('from')} aria-label={t('swap.from')} />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">{t('swap.to')}</span>
            <Input type="date" value={period.to} onChange={set('to')} aria-label={t('swap.to')} />
          </label>
          <Button variant="outline" asChild disabled={!valid}>
            <Link to={`/print/bullion/cash-book/${account.id}?from=${period.from}&to=${period.to}`} target="_blank" rel="noreferrer">
              <Printer /> {t('cash.print')}
            </Link>
          </Button>
          <Button variant="outline" asChild disabled={!valid}>
            <a href={`/api/bullion/reports/cash-book?${bookQuery(account.id, period.from, period.to, { format: 'csv' })}`} download={`${account.account_code}-${period.from}-${period.to}.csv`}>
              <Download /> {t('cash.excel')}
            </a>
          </Button>
        </div>
      </div>
      {!valid ? (
        <p className="text-sm text-destructive">{t('cash.badPeriod')}</p>
      ) : !b ? (
        <Skeleton className="h-40" />
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-4">
            {[
              ['cash.openingOn', b.opening, { d: longDate(`${period.from}T12:00:00`) }],
              ['cash.totalIn', b.totals.money_in],
              ['cash.totalOut', b.totals.money_out],
              ['cash.closingOn', b.closing, { d: longDate(`${period.to}T12:00:00`) }],
            ].map(([k, val, opt]) => (
              <div key={k} className="rounded-lg border bg-card p-4 shadow-sm">
                <dt className="text-sm text-muted-foreground">{t(k, opt)}</dt>
                <dd className="text-lg font-semibold tabular-nums">{money(val, c)}</dd>
              </div>
            ))}
          </dl>
          <div className="overflow-x-auto rounded-lg border bg-card shadow-sm">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">{t('fixing.date')}</th>
                  <th className="px-3 py-2 font-medium">{t('cash.payment')}</th>
                  <th className="px-3 py-2 font-medium">{t('invoices.party')}</th>
                  <th className="px-3 py-2 font-medium">{t('payments.reference')}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('cash.in')}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('cash.out')}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('cash.balance')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                <tr className="bg-muted/30 text-muted-foreground">
                  <td className="px-3 py-2" colSpan={6}>
                    {t('cash.openingRow')}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(b.opening, c)}</td>
                </tr>
                {b.rows.map((r) => (
                  <tr key={r.payment_id}>
                    <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{shortDate(r.paid_at)}</td>
                    <td className="px-3 py-2">
                      <Link className="font-medium hover:underline" to={`/bullion/payments/${r.payment_id}`}>
                        {r.payment_no}
                      </Link>
                      <span className="ml-2 text-xs text-muted-foreground">{t(`payments.methods.${r.method}`)}</span>
                    </td>
                    <td className="px-3 py-2">{r.party ?? '—'}</td>
                    <td className="px-3 py-2">{r.reference_no ?? '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.money_in == null ? <span className="text-muted-foreground">—</span> : money(r.money_in, c)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.money_out == null ? <span className="text-muted-foreground">—</span> : <span className="text-destructive">{money(r.money_out, c)}</span>}</td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums">{money(r.balance, c)}</td>
                  </tr>
                ))}
                {!b.rows.length && (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                      {t('cash.noMoves')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">{t('cash.approvedOnly')}</p>
        </>
      )}
    </section>
  );
}

export default function CashBank() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(null); // {} new, {account} edit
  const [showInactive, setShowInactive] = useState(false);
  const q = useQuery({ queryKey: ['cash', 'accounts', showInactive], queryFn: async () => (await api(`/bullion/accounts?page_size=200${showInactive ? '' : '&status=active'}`)).data });
  const manage = can(user, 'bullion', MANAGE);
  const accounts = q.data ?? [];
  const current = accounts.find((a) => a.id === selected) ?? accounts[0];
  const offices = [...new Map(accounts.map((a) => [a.location.id, a.location])).values()];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.cash-bank')}
        subtitle={t('cash.subtitle')}
        action={
          manage && (
            <Button onClick={() => setEditing({})}>
              <Plus /> {t('cash.new')}
            </Button>
          )
        }
      />
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
        {t('cash.showInactive')}
      </label>
      {q.isPending && <Skeleton className="h-32" />}
      {!q.isPending && !accounts.length && <p className="rounded-lg border bg-card px-3 py-8 text-center text-muted-foreground">{t('cash.empty')}</p>}
      {offices.map((o) => (
        <section key={o.id} className="space-y-2">
          <h2 className="flex items-center gap-1 text-sm font-medium text-muted-foreground">
            <Building2 className="size-4" /> {o.name}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {accounts
              .filter((a) => a.location.id === o.id)
              .map((a) => (
                <div key={a.id} className={cn('relative rounded-lg border bg-card p-4 transition-colors', current?.id === a.id && 'border-primary ring-1 ring-primary')}>
                  <button type="button" className="block w-full text-left" aria-pressed={current?.id === a.id} onClick={() => setSelected(a.id)}>
                    <p className="pr-8 font-medium">{a.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {t(`cash.types.${a.account_type}`)} · {a.currency_code} · {a.account_code}
                    </p>
                    <p className="mt-3 text-xs text-muted-foreground">{t('cash.current')}</p>
                    <p className={cn('text-xl font-semibold tabular-nums', Number(a.balance) < 0 && 'text-destructive')}>{money(a.balance, a.currency_code)}</p>
                    {!a.is_active && (
                      <Badge variant="outline" className="mt-2">
                        {t('cash.inactive')}
                      </Badge>
                    )}
                  </button>
                  {manage && (
                    <Button variant="ghost" size="icon-sm" className="absolute top-2 right-2" aria-label={t('cash.edit', { name: a.name })} onClick={() => setEditing({ account: a })}>
                      <Pencil />
                    </Button>
                  )}
                </div>
              ))}
          </div>
        </section>
      ))}
      {current && <Statement key={current.id} account={current} />}
      {editing && <AccountDialog account={editing.account} onClose={() => setEditing(null)} onSaved={(a) => setSelected(a.id)} />}
    </div>
  );
}
