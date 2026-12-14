import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Pencil, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PartySwap } from '../swap/settings';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, money } from '@/lib/format';
import { cn } from '@/lib/utils';
import { usePhone } from '@/lib/use-media';
import { ApprovalBadge, Signed } from './parts';
import { entries, LEDGER_PERM } from './helpers';

// Supplier/customer profile from the Stitch design ("MOD Gold — Supplier profile"): balance cards,
// Details and Ledger. Invoices, Payments and Swap settings tabs arrive with those screens.

const fmtDate = (v) => new Date(v).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
const num = (v) => (v == null || Number(v) === 0 ? '' : Number(v));

function Card({ label, children, note }) {
  return (
    <div className="space-y-1 rounded-xl border bg-card p-4 shadow-xs">
      <p className="text-sm text-muted-foreground">{label}</p>
      <div className="text-xl font-semibold">{children}</div>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

export function Balances({ closing }) {
  const { t } = useTranslation();
  const m = entries(closing?.money);
  const metal = closing?.metal ?? {};
  const owe = (v) => (v > 0 ? t('parties.theyOwe') : v < 0 ? t('parties.weOwe') : t('parties.settled'));
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <Card label={t('parties.moneyBalance')} note={m.length === 1 ? owe(m[0][1]) : undefined}>
        {m.length ? m.map(([c, v]) => <Signed key={c} value={v}><span className="block">{money(Math.abs(v), c)}</span></Signed>) : money(0)}
      </Card>
      {['gold', 'silver'].map((k) => (
        <Card key={k} label={t(`parties.${k}Balance`)} note={metal[k] ? owe(Number(metal[k])) : undefined}>
          <Signed value={Number(metal[k] ?? 0)}>{grams(Math.abs(Number(metal[k] ?? 0)))} g</Signed>
        </Card>
      ))}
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
    <dl className="grid gap-x-8 gap-y-4 rounded-xl border bg-card p-5 sm:grid-cols-2">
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
      <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
        <label className="space-y-1 text-sm">
          <span className="block font-medium">{t('parties.from')}</span>
          <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block font-medium">{t('parties.to')}</span>
          <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </label>
        <p className="pb-2 text-xs text-muted-foreground">{t('parties.ledgerSides')}</p>
      </div>
      {phone && !loading && rows.length > 0 ? (
        <ul className="divide-y rounded-xl border bg-card">
          {rows.map((r) => (
            <EntryCard key={r.id} r={r} />
          ))}
        </ul>
      ) : (
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-muted-foreground">
            <tr>
              {cols.map((c, i) => (
                <th key={c} className={cn('px-3 py-3 font-medium whitespace-nowrap', i > 2 && 'text-right')}>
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
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums">{fmtDate(r.entry_date)}</td>
                    <td className="px-3 py-2">{t(`parties.source.${r.source_type}`, { defaultValue: r.source_type.replace(/_/g, ' ') })}</td>
                    <td className="px-3 py-2 text-muted-foreground">
                      <Reference r={r} module={module} onDeleteOpening={onDeleteOpening} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(r.money_debit) !== '' ? money(r.money_debit, r.currency_code) : ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(r.money_credit) !== '' ? money(r.money_credit, r.currency_code) : ''}</td>
                    {!noMetal && <td className="px-3 py-2 text-right tabular-nums">{num(r.metal_debit_g) !== '' ? `${grams(r.metal_debit_g)}${isGold ? '' : ` ${t(`metal.${r.metal}`)}`}` : ''}</td>}
                    {!noMetal && <td className="px-3 py-2 text-right tabular-nums">{num(r.metal_credit_g) !== '' ? `${grams(r.metal_credit_g)}${isGold ? '' : ` ${t(`metal.${r.metal}`)}`}` : ''}</td>}
                    <td className="px-3 py-2 text-right">{runMoney != null && <Signed value={Number(runMoney)}>{money(runMoney, r.currency_code)}</Signed>}</td>
                    {!noMetal && <td className="px-3 py-2 text-right">{runMetal != null && <Signed value={Number(runMetal)}>{grams(runMetal)}</Signed>}</td>}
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

export default function PartyProfile() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module, id } = useParams();
  const navigate = useNavigate();
  const [from, setFrom] = useState(() => day(new Date(Date.now() - 30 * 86_400_000)));
  const [to, setTo] = useState(() => day(new Date()));
  const ledger = can(user, module, LEDGER_PERM[module]);
  const swap = module === 'bullion' && can(user, 'bullion', 'bullion.swap.view');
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{party.name}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-mono text-muted-foreground">{party.party_code}</span>
            <Badge variant="secondary">{t(`parties.type.${party.party_type}`)}</Badge>
            <Badge variant="secondary">{t(`parties.entity.${party.entity_type}`)}</Badge>
            <ApprovalBadge party={party} />
          </div>
        </div>
        {can(user, module, 'parties.manage') && (
          <Button variant="outline" onClick={() => navigate('edit')}>
            <Pencil /> {t('parties.editShort')}
          </Button>
        )}
      </div>
      {ledger && <Balances closing={now.data?.closing} />}
      <Tabs defaultValue={ledger ? 'ledger' : 'details'}>
        <TabsList>
          <TabsTrigger value="details">{t('parties.details')}</TabsTrigger>
          {ledger && <TabsTrigger value="ledger">{t('parties.ledger')}</TabsTrigger>}
          {swap && <TabsTrigger value="swap">{t('nav.swap')}</TabsTrigger>}
        </TabsList>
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
