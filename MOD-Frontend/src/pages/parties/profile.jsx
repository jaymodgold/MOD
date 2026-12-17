import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Pencil, Printer, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DateRange } from '@/components/filters';
import { Tone } from '@/components/tone';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PartySwap } from '../swap/settings';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, money, ounces, rate, shortDate } from '@/lib/format';
import { InvoiceStatus } from '../invoices/parts';
import { cn } from '@/lib/utils';
import { usePhone } from '@/lib/use-media';
import { ApprovalBadge, Signed } from './parts';
import { entries, LEDGER_PERM } from './helpers';
import { Table } from '../setup/common';
import { LotStatus } from '../lots/list';

// Supplier/customer profile from the Stitch design ("MOD Gold — Supplier profile"): balance cards,
// Unfixed grams (bullion), Edit and Print statement; tabs Details, Ledger, Invoices, Payments, Swap settings.

// The Stitch ledger shows dates as 2024-10-28.
const fmtDate = (v) => {
  const d = new Date(v);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const num = (v) => (v == null || Number(v) === 0 ? '' : Number(v));

function Card({ label, children, note }) {
  return (
    <div className="space-y-1 rounded-lg border bg-card p-4 shadow-sm">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="text-xl font-semibold whitespace-nowrap">{children}</div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

export function Balances({ closing, unfixed }) {
  const { t } = useTranslation();
  const m = entries(closing?.money);
  const metal = closing?.metal ?? {};
  const owe = (v) => (v > 0 ? t('parties.theyOwe') : v < 0 ? t('parties.weOwe') : t('parties.settled'));
  return (
    <div className={cn('grid gap-4 sm:grid-cols-2', unfixed !== undefined ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>
      <Card label={t('parties.moneyBalance')} note={m.length === 1 ? owe(m[0][1]) : undefined}>
        {m.length ? m.map(([c, v]) => <Signed key={c} value={v}><span className="block">{money(Math.abs(v), c)}</span></Signed>) : money(0)}
      </Card>
      {['gold', 'silver'].map((k) => (
        <Card key={k} label={t(`parties.${k}Balance`)} note={metal[k] ? owe(Number(metal[k])) : undefined}>
          <Signed value={Number(metal[k] ?? 0)}>{grams(Math.abs(Number(metal[k] ?? 0)))} g</Signed>
        </Card>
      ))}
      {unfixed !== undefined && (
        <Card label={t('parties.unfixedGrams')}>
          <span className="inline-flex items-center gap-2">
            {grams(Math.abs(unfixed ?? 0))} g
            {!!unfixed && <Tone tone="blue">{t(unfixed > 0 ? 'dashboard.long' : 'dashboard.short')}</Tone>}
          </span>
        </Card>
      )}
    </div>
  );
}

function Details({ p }) {
  const { t } = useTranslation();
  const rows = [
    ['parties.partyType', t(`parties.type.${p.party_type}`)],
    ['parties.entityType', t(`parties.entity.${p.entity_type}`)],
    ['parties.contact', p.contact_person],
    ['offices.phone', p.phone],
    ['offices.email', p.email],
    ['offices.address', p.address],
    ['offices.city', p.city],
    ['offices.country', p.country],
    ['parties.agent', p.agent?.name ?? t('parties.direct')],
  ];
  return (
    <dl className="grid gap-x-8 gap-y-4 rounded-lg border bg-card p-5 sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-sm text-muted-foreground">{t(k)}</dt>
          <dd className="font-medium">{v || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One ledger entry as a card (phone). */
function EntryCard({ r }) {
  const { t } = useTranslation();
  const amount = r.money_debit ? money(r.money_debit, r.currency_code) : r.money_credit ? `−${money(r.money_credit, r.currency_code)}` : null;
  const metal = r.metal_debit_g ? `${grams(r.metal_debit_g)} g` : r.metal_credit_g ? `−${grams(r.metal_credit_g)} g` : null;
  const runMoney = r.currency_code ? r.balance.money[r.currency_code] : null;
  const runMetal = r.metal ? r.balance.metal[r.metal] : null;
  return (
    <li className="space-y-2 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium">{t(`parties.source.${r.source_type}`, { defaultValue: r.source_type.replace(/_/g, ' ') })}</p>
          <p className="text-xs text-muted-foreground">
            {fmtDate(r.entry_date)} · {r.remarks ?? `#${r.source_id}`}
          </p>
        </div>
        <div className="text-right text-sm font-medium tabular-nums">
          {amount && <p>{amount}</p>}
          {metal && (
            <p>
              {metal}
              {r.metal !== 'gold' ? ` ${t(`metal.${r.metal}`)}` : ''}
            </p>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {t('parties.balanceAfter')}:{' '}
        {runMoney != null && <Signed value={Number(runMoney)}>{money(runMoney, r.currency_code)}</Signed>}
        {runMoney != null && runMetal != null && ' · '}
        {runMetal != null && <Signed value={Number(runMetal)}>{grams(runMetal)} g</Signed>}
      </p>
    </li>
  );
}

const DOC_PATH = { invoice: 'invoices', payment: 'payments', fixing: 'fixing' };

/** A row's document: its number linking to the page, else the remarks; openings can be removed. */
function Reference({ r, module, onDeleteOpening }) {
  const { t } = useTranslation();
  if (r.link && DOC_PATH[r.link.type]) {
    return (
      <Link className="font-medium text-foreground hover:underline" to={`/${module}/${DOC_PATH[r.link.type]}/${r.link.id}`}>
        {r.number}
      </Link>
    );
  }
  return (
    <span className="inline-flex items-center gap-1">
      {r.number ?? r.remarks ?? `#${r.source_id}`}
      {r.source_type === 'opening' && onDeleteOpening && (
        <Button variant="ghost" size="icon-xs" aria-label={t('ledger.deleteOpening')} onClick={() => onDeleteOpening(r)}>
          <Trash2 />
        </Button>
      )}
    </span>
  );
}

/** Ledger entries for a date range; `noMetal` hides the metal columns (agents). */
export function Ledger({ rows, loading, from, to, setFrom, setTo, noMetal = false, onDeleteOpening }) {
  const { t } = useTranslation();
  const { module } = useParams();
  const phone = usePhone();
  const cols = ['date', 'source', 'reference', 'moneyDebit', 'moneyCredit', ...(noMetal ? [] : ['goldDebit', 'goldCredit']), 'runningMoney', ...(noMetal ? [] : ['runningGold'])];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <DateRange from={from} to={to} onChange={(r) => (setFrom(r.from), setTo(r.to))} />
        <p className="text-xs text-muted-foreground">{t('parties.ledgerSides')}</p>
      </div>
      {phone && !loading && rows.length > 0 ? (
        <ul className="divide-y rounded-lg border bg-card">
          {rows.map((r) => (
            <EntryCard key={r.id} r={r} />
          ))}
        </ul>
      ) : (
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              {cols.map((c, i) => (
                <th key={c} className={cn('px-2 py-3 font-medium', i > 2 && 'text-right')}>
                  {t(`parties.col.${c}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {loading ? (
              <tr>
                <td colSpan={cols.length} className="p-4">
                  <Skeleton className="h-8" />
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={cols.length} className="px-4 py-10 text-center text-muted-foreground">
                  {t('parties.noEntries')}
                </td>
              </tr>
            ) : (
              rows.map((r) => {
                const isGold = r.metal === 'gold';
                const runMoney = r.currency_code ? r.balance.money[r.currency_code] : null;
                const runMetal = r.metal ? r.balance.metal[r.metal] : null;
                return (
                  <tr key={r.id}>
                    <td className="px-2 py-2 whitespace-nowrap tabular-nums">{fmtDate(r.entry_date)}</td>
                    <td className="px-2 py-2">
                      <span className="rounded bg-secondary px-2 py-0.5 text-[11px] font-medium">{t(`parties.source.${r.source_type}`, { defaultValue: r.source_type.replace(/_/g, ' ') })}</span>
                    </td>
                    <td className="px-2 py-2 text-muted-foreground">
                      <Reference r={r} module={module} onDeleteOpening={onDeleteOpening} />
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{num(r.money_debit) !== '' ? money(r.money_debit, r.currency_code) : ''}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{num(r.money_credit) !== '' ? money(r.money_credit, r.currency_code) : ''}</td>
                    {!noMetal && <td className="px-2 py-2 text-right tabular-nums">{num(r.metal_debit_g) !== '' ? `${grams(r.metal_debit_g)}${isGold ? '' : ` ${t(`metal.${r.metal}`)}`}` : ''}</td>}
                    {!noMetal && <td className="px-2 py-2 text-right tabular-nums">{num(r.metal_credit_g) !== '' ? `${grams(r.metal_credit_g)}${isGold ? '' : ` ${t(`metal.${r.metal}`)}`}` : ''}</td>}
                    <td className="px-2 py-2 text-right">{runMoney != null && <Signed value={Number(runMoney)}>{money(runMoney, r.currency_code)}</Signed>}</td>
                    {!noMetal && <td className="px-2 py-2 text-right">{runMetal != null && <Signed value={Number(runMetal)}>{grams(runMetal)}</Signed>}</td>}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      )}
    </div>
  );
}

const day = (d) => d.toISOString().slice(0, 10);

/** The party's bullion invoices (newest first), opening each one. */
function PartyInvoices({ partyId }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['parties', 'invoices', partyId], queryFn: async () => (await api(`/bullion/invoices?party_id=${partyId}&page_size=50`)).data });
  const columns = [
    { key: 'no', label: t('invoices.number'), title: true, render: (i) => <span className="font-medium">{i.invoice_no}</span> },
    { key: 'date', label: t('invoices.date'), render: (i) => shortDate(i.invoice_date) },
    { key: 'type', label: t('invoices.typeCol'), render: (i) => t(`invoices.type.${i.invoice_type}`) },
    { key: 'pricing', label: t('invoices.pricing'), render: (i) => <Tone tone={i.pricing_type === 'fixed' ? 'blue' : 'amber'}>{t(`invoices.pricingType.${i.pricing_type}`)}</Tone> },
    { key: 'total', label: t('invoices.total'), className: 'text-right tabular-nums', render: (i) => (i.total_amount != null ? money(i.total_amount, i.currency_code) : '—') },
    { key: 'paid', label: t('invoices.paid'), className: 'text-right tabular-nums', render: (i) => money(i.paid_amount, i.currency_code) },
    { key: 'status', label: t('setup.status'), render: (i) => <InvoiceStatus status={i.status} /> },
  ];
  return <Table columns={columns} rows={q.data ?? []} loading={q.isPending} empty={t('invoices.empty')} onRowClick={(i) => navigate(`/bullion/invoices/${i.id}`)} rowLabel={(i) => i.invoice_no} />;
}

/** The metal lots this party is on (newest first) with its own share in ounces; opens each lot. */
function PartyLots({ partyId }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['lots', 'list', 'party', partyId], queryFn: async () => (await api(`/bullion/metal-lots?party_id=${partyId}&page_size=50`)).data });
  const columns = [
    { key: 'no', label: t('lot.no'), title: true, render: (l) => <span className="font-medium">{l.lot_no}</span> },
    { key: 'date', label: t('lot.date'), render: (l) => shortDate(l.lot_date) },
    { key: 'metal', label: t('lot.metal'), tablet: false, render: (l) => t(`metal.${l.metal}`) },
    { key: 'oz', label: t('lot.oz'), tablet: false, className: 'text-right tabular-nums', render: (l) => ounces(l.totals.weight_oz) },
    { key: 'avg', label: t('lot.avgRate'), className: 'text-right tabular-nums', render: (l) => rate(l.totals.average_rate_per_oz, l.currency_code) },
    { key: 'share', label: t('lot.partyShare'), className: 'text-right tabular-nums', render: (l) => ounces(l.party_weight_oz) },
    { key: 'status', label: t('setup.status'), render: (l) => <LotStatus status={l.status} /> },
  ];
  return <Table columns={columns} rows={q.data ?? []} loading={q.isPending} empty={t('lot.noLotsOfParty')} onRowClick={(l) => navigate(`/bullion/metal-lots/${l.id}`)} rowLabel={(l) => l.lot_no} />;
}

/** The party's bullion payments (newest first), opening each one. */
function PartyPayments({ partyId }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['parties', 'payments', partyId], queryFn: async () => (await api(`/bullion/payments?party_id=${partyId}&page_size=50`)).data });
  const columns = [
    { key: 'no', label: t('payments.number'), title: true, render: (p) => <span className="font-medium">{p.payment_no}</span> },
    { key: 'date', label: t('payments.date'), render: (p) => shortDate(p.paid_at) },
    { key: 'dir', label: t('payments.direction'), render: (p) => t(`payments.dir.${p.direction}`) },
    { key: 'method', label: t('payments.method'), render: (p) => t(`payments.methods.${p.method}`) },
    { key: 'amount', label: t('payments.amount'), className: 'text-right tabular-nums', render: (p) => (p.amount != null ? money(p.amount, p.currency_code) : p.metal_fine_weight_g != null ? `${grams(p.metal_fine_weight_g)} g` : '—') },
    { key: 'status', label: t('setup.status'), render: (p) => <Tone tone={{ approved: 'green', pending: 'amber', rejected: 'red', cancelled: 'grey' }[p.status]}>{t(`payments.status.${p.status}`)}</Tone> },
  ];
  return <Table columns={columns} rows={q.data ?? []} loading={q.isPending} empty={t('payments.empty')} onRowClick={(p) => navigate(`/bullion/payments/${p.id}`)} rowLabel={(p) => p.payment_no} />;
}

export default function PartyProfile() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module, id } = useParams();
  const navigate = useNavigate();
  const [from, setFrom] = useState(() => day(new Date(Date.now() - 30 * 86_400_000)));
  const [to, setTo] = useState(() => day(new Date()));
  const ledger = can(user, module, LEDGER_PERM[module]);
  const swap = module === 'bullion' && can(user, 'bullion', 'bullion.swap.view');
  const docs = module === 'bullion' && can(user, 'bullion', 'bullion.invoice.view');
  const pays = module === 'bullion' && can(user, 'bullion', 'bullion.payment.view');
  const lots = module === 'bullion' && can(user, 'bullion', 'bullion.lot.view');
  const unfixedQ = useQuery({
    queryKey: ['parties', 'unfixed', id],
    queryFn: async () => {
      const r = await api(`/bullion/reports/unfixed?party_id=${id}&metal=gold`);
      return (r.rows ?? r.data?.rows ?? []).reduce((a, x) => a + Number(x.net_g ?? 0), 0);
    },
    enabled: module === 'bullion' && docs,
  });
  const p = useQuery({ queryKey: ['parties', 'one', id], queryFn: async () => (await api(`/parties/${id}`)).data });
  const now = useQuery({
    queryKey: ['parties', 'statement', module, id, 'now'],
    queryFn: async () => (await api(`/${module}/ledger/statement?party_id=${id}`)).data,
    enabled: ledger,
  });
  const period = useQuery({
    queryKey: ['parties', 'statement', module, id, from, to],
    queryFn: async () => {
      const q = new URLSearchParams({ party_id: id, from: new Date(`${from}T00:00:00`).toISOString(), to: new Date(`${to}T23:59:59.999`).toISOString() });
      return (await api(`/${module}/ledger/statement?${q}`)).data;
    },
    enabled: ledger && !!from && !!to,
  });

  if (p.isPending) return <Skeleton className="h-40" />;
  if (p.isError) {
    return (
      <div className="space-y-4">
        <Link to={`/${module}/parties`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {t('nav.parties')}
        </Link>
        <p className="text-muted-foreground">{t('parties.notFound')}</p>
      </div>
    );
  }
  const party = p.data;
  return (
    <div className="space-y-6">
      <Link to={`/${module}/parties`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
        <ArrowLeft className="size-4" /> {t('nav.parties')}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">{party.name}</h1>
          <span className="text-sm text-muted-foreground">{party.party_code}</span>
          <Tone tone={{ supplier: 'blue', customer: 'violet', both: 'amber' }[party.party_type]}>{t(`parties.type.${party.party_type}`)}</Tone>
          <Tone>{t(`parties.entity.${party.entity_type}`)}</Tone>
          {party.approval_status !== 'approved' && <ApprovalBadge party={party} />}
        </div>
        <div className="flex gap-2">
          {can(user, module, 'parties.manage') && (
            <Button variant="outline" onClick={() => navigate('edit')}>
              <Pencil /> {t('parties.editShort')}
            </Button>
          )}
          {ledger && module === 'bullion' && (
            <Button asChild>
              <Link to={`/print/bullion/ledger/party/${party.id}?from=${from}&to=${to}`} target="_blank">
                <Printer /> {t('parties.printStatement')}
              </Link>
            </Button>
          )}
        </div>
      </div>
      {ledger && <Balances closing={now.data?.closing} unfixed={module === 'bullion' && unfixedQ.data !== undefined ? unfixedQ.data : undefined} />}
      <Tabs defaultValue={ledger ? 'ledger' : 'details'}>
        <TabsList>
          <TabsTrigger value="details">{t('parties.details')}</TabsTrigger>
          {ledger && <TabsTrigger value="ledger">{t('parties.ledger')}</TabsTrigger>}
          {docs && <TabsTrigger value="invoices">{t('nav.invoices')}</TabsTrigger>}
          {pays && <TabsTrigger value="payments">{t('nav.payments')}</TabsTrigger>}
          {lots && <TabsTrigger value="lots">{t('lot.lotsOfParty')}</TabsTrigger>}
          {swap && <TabsTrigger value="swap">{t('parties.swapSettings')}</TabsTrigger>}
        </TabsList>
        {docs && (
          <TabsContent value="invoices" className="pt-4">
            <PartyInvoices partyId={party.id} />
          </TabsContent>
        )}
        {pays && (
          <TabsContent value="payments" className="pt-4">
            <PartyPayments partyId={party.id} />
          </TabsContent>
        )}
        {lots && (
          <TabsContent value="lots" className="pt-4">
            <PartyLots partyId={party.id} />
          </TabsContent>
        )}
        {swap && (
          <TabsContent value="swap" className="pt-4">
            <PartySwap party={party} />
          </TabsContent>
        )}
        <TabsContent value="details" className="pt-4">
          <Details p={party} />
        </TabsContent>
        {ledger && (
          <TabsContent value="ledger" className="pt-4">
            <Ledger rows={period.data?.rows ?? []} loading={period.isPending} from={from} to={to} setFrom={setFrom} setTo={setTo} />
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
