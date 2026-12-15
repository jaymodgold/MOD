import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { useOffice } from '@/layout/use-office';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import i18n from 'i18next';
import { dateTime, relativeDateTime, shortDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { usePhone } from '@/lib/use-media';
import { Table } from '../setup/common';
import { RangePicker, RateChart } from './chart';
import { since } from './series';

// Jewellery metal rates from the Stitch design ("MOD Gold — Jewellery metal rates"): per-gram
// selling, wholesale, old gold buy and exchange value for each karat. Saving adds new rows for the
// karats that changed; the newest row of a karat replaces the older one as a whole.

const COMPANY = 'company';
const FIELDS = ['sell_rate_per_g', 'wholesale_rate_per_g', 'old_gold_buy_rate_per_g', 'exchange_value_per_g'];
const DEFAULT_KARATS = [
  { metal: 'gold', purity_name: '24K', purity_pct: '99.9' },
  { metal: 'gold', purity_name: '22K', purity_pct: '91.6' },
  { metal: 'gold', purity_name: '21K', purity_pct: '87.5' },
  { metal: 'gold', purity_name: '18K', purity_pct: '75' },
  { metal: 'silver', purity_name: '999', purity_pct: '99.9' },
  { metal: 'silver', purity_name: '925', purity_pct: '92.5' },
];
const RATE_RE = /^\d+(\.\d{1,4})?$/;
const key = (r) => `${r.metal}|${r.purity_name}`;
const num = (v) => (v == null || v === '' ? '' : String(Number(v)));
const fmt = (v) => (v == null ? '—' : Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 }));

function AddPurity({ open, onClose, onAdd, taken }) {
  const { t } = useTranslation();
  const [metal, setMetal] = useState('gold');
  const [name, setName] = useState('');
  const [pct, setPct] = useState('');
  const n = name.trim().toUpperCase();
  const err = !n ? null : taken.has(`${metal}|${n}`) ? t('metal.karatExists') : pct && !(Number(pct) > 0 && Number(pct) <= 100) ? t('metal.pctRule') : null;
  const ok = n && pct && !err;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('metal.addPurity')}</DialogTitle>
          <DialogDescription>{t('metal.addPurityText')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="p-metal">{t('metal.col.metal')}</Label>
            <Select value={metal} onValueChange={setMetal}>
              <SelectTrigger id="p-metal" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="gold">{t('metal.gold')}</SelectItem>
                <SelectItem value="silver">{t('metal.silver')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="p-name">{t('metal.karat')}</Label>
            <Input id="p-name" placeholder="20K" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="p-pct">{t('metal.col.purity')}</Label>
            <Input id="p-pct" inputMode="decimal" placeholder="83.3" value={pct} onChange={(e) => setPct(e.target.value.trim())} />
          </div>
        </div>
        {err && (
          <p role="alert" className="text-sm text-destructive">
            {err}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('setup.cancel')}
          </Button>
          <Button
            disabled={!ok}
            onClick={() => {
              onAdd({ metal, purity_name: n, purity_pct: pct });
              setName('');
              setPct('');
            }}
          >
            {t('metal.add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RateSheet({ scope, setScope, offices, seesAll, manage, currencies, companyCurrency }) {
  const { t } = useTranslation();
  const phone = usePhone();
  const qc = useQueryClient();
  const office = offices.find((o) => String(o.id) === scope);
  const [picked, setPicked] = useState(null);
  const companyCur = picked ?? companyCurrency;
  const cur = useQuery({
    queryKey: ['jewellery-rates', 'current', scope, office ? null : companyCur],
    queryFn: async () => (await api(`/jewellery/rates/current${office ? `?location_id=${office.id}` : companyCur ? `?currency_code=${companyCur}` : ''}`)).data,
  });
  const [extra, setExtra] = useState([]);
  const [edits, setEdits] = useState({}); // only what the user typed; the rest shows the active sheet
  const [adding, setAdding] = useState(false);
  const current = useMemo(() => Object.fromEntries((cur.data?.data ?? []).map((r) => [key(r), r])), [cur.data]);
  const karats = useMemo(() => {
    const seen = new Map(DEFAULT_KARATS.map((k) => [key(k), k]));
    for (const r of [...(cur.data?.data ?? []), ...extra]) if (!seen.has(key(r))) seen.set(key(r), r);
    return [...seen.values()].sort((a, b) => a.metal.localeCompare(b.metal) || Number(b.purity_pct) - Number(a.purity_pct));
  }, [cur.data, extra]);
  // Inputs start from the active sheet so a saved karat keeps its other rates.
  const val = (k, f) => edits[key(k)]?.[f] ?? num(current[key(k)]?.[f]);
  const edit = (k, f, v) => setEdits({ ...edits, [key(k)]: { ...edits[key(k)], [f]: v } });
  const changed = karats.filter((k) => FIELDS.some((f) => val(k, f) !== num(current[key(k)]?.[f])));
  const invalid = changed.some((k) => FIELDS.some((f) => val(k, f) && !(RATE_RE.test(val(k, f)) && Number(val(k, f)) > 0)) || FIELDS.every((f) => !val(k, f)));
  const save = useMutation({
    mutationFn: () =>
      api('/jewellery/rates', {
        method: 'POST',
        body: {
          rates: changed.map((k) => ({
            metal: k.metal,
            purity_name: k.purity_name,
            purity_pct: String(Number(k.purity_pct)),
            location_id: office ? office.id : null,
            ...(!office && companyCur && { currency_code: companyCur }),
            ...Object.fromEntries(FIELDS.map((f) => [f, val(k, f) || null])),
          })),
        },
      }),
    onSuccess: () => {
      toast.success(t('metal.saved'));
      setExtra([]);
      setEdits({});
      qc.invalidateQueries({ queryKey: ['jewellery-rates'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
  });
  const currency = cur.data?.currency_code ?? office?.currency_code ?? '';

  return (
    <section className="overflow-hidden rounded-lg border bg-card shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
        <div>
          <h2 className="text-base font-semibold">{t('metal.todaySheetGram')}</h2>
          <p className="text-sm text-muted-foreground">{t('metal.jewelSheetHint')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground" id="j-scope">{t('metal.scope')}</span>
            <Select
              value={scope}
              onValueChange={(v) => {
                setScope(v);
                setEdits({});
                setExtra([]);
              }}
            >
              <SelectTrigger className="w-56" aria-labelledby="j-scope">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {seesAll && <SelectItem value={COMPANY}>{t('metal.companyWide')}</SelectItem>}
                {offices.map((o) => (
                  <SelectItem key={o.id} value={String(o.id)}>
                    {o.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground" id="j-currency">{t('rates.currency')}</span>
            <Select value={currency || ''} onValueChange={(v) => (setPicked(v), setEdits({}))} disabled={!!office}>
              <SelectTrigger className="w-24" aria-labelledby="j-currency">
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                {currencies.map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    {c.code}
                  </SelectItem>
                ))}
                {currency && !currencies.some((c) => c.code === currency) && <SelectItem value={currency}>{currency}</SelectItem>}
              </SelectContent>
            </Select>
          </div>
          {manage && (
            <>
              <Button variant="outline" onClick={() => setAdding(true)}>
                <Plus /> {t('metal.addPurity')}
              </Button>
              <Button disabled={!changed.length || invalid || save.isPending} onClick={() => save.mutate()}>
                {t('metal.saveRates')}
              </Button>
            </>
          )}
        </div>
      </div>
      {(() => {
        const input = (k, name, f, wide) => {
          const v = val(k, f);
          return (
            <Input
              inputMode="decimal"
              className={cn('tabular-nums', wide ? 'w-full' : 'w-32')}
              aria-label={`${name} · ${t(`metal.short.${f}`)}`}
              aria-invalid={!!v && !(RATE_RE.test(v) && Number(v) > 0)}
              disabled={!manage}
              value={v}
              onChange={(e) => edit(k, f, e.target.value.trim())}
            />
          );
        };
        const updated = (c) =>
          c ? (
            <>
              {relativeDateTime(c.effective_at)}
              {office && c.scope === 'company' && <span className="block">{t('metal.fromCompany')}</span>}
            </>
          ) : (
            t('metal.notSet')
          );
        // Phone: one card per karat, four labelled rates in two columns ("Jewellery metal rates (phone)").
        if (phone) {
          return (
            <div className="space-y-3 p-4">
              {karats.map((k) => {
                const name = `${k.purity_name} ${t(`metal.${k.metal}`)}`;
                return (
                  <article key={key(k)} className="space-y-3 rounded-lg border p-4">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="font-medium">{name}</p>
                      <p className="text-sm tabular-nums text-muted-foreground">{Number(k.purity_pct).toFixed(2)}%</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      {FIELDS.map((f) => (
                        <label key={f} className="space-y-1 text-sm">
                          <span className="block font-medium">
                            {t(`metal.short.${f}`)} ({currency})
                          </span>
                          {input(k, name, f, true)}
                        </label>
                      ))}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t('metal.col.updated')}: {updated(current[key(k)])}
                    </p>
                  </article>
                );
              })}
            </div>
          );
        }
        return (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">{t('metal.col.karat')}</th>
                  <th className="px-4 py-3 font-medium">{t('metal.col.purity')}</th>
                  {FIELDS.map((f) => (
                    <th key={f} className="px-4 py-3 font-medium whitespace-nowrap">
                      {t(`metal.col.${f}`, { currency })}
                    </th>
                  ))}
                  <th className="hidden px-4 py-3 font-medium lg:table-cell">{t('metal.col.updated')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {karats.map((k) => {
                  const name = `${k.purity_name} ${t(`metal.${k.metal}`)}`;
                  return (
                    <tr key={key(k)}>
                      <td className="px-4 py-3 font-medium whitespace-nowrap">{name}</td>
                      <td className="px-4 py-3 tabular-nums">{Number(k.purity_pct).toFixed(2)}%</td>
                      {FIELDS.map((f) => (
                        <td key={f} className="px-4 py-3">
                          {input(k, name, f, false)}
                        </td>
                      ))}
                      <td className="hidden px-4 py-3 text-xs whitespace-nowrap text-muted-foreground lg:table-cell">{updated(current[key(k)])}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })()}
      {manage && (
        <p className={cn('border-t px-5 py-3 text-sm', invalid ? 'text-destructive' : 'text-muted-foreground')}>{invalid ? t('metal.jewelRule') : t('metal.changedCount', { count: changed.length })}</p>
      )}
      <AddPurity
        open={adding}
        taken={new Set(karats.map(key))}
        onClose={() => setAdding(false)}
        onAdd={(k) => {
          setExtra([...extra, k]);
          setAdding(false);
        }}
      />
    </section>
  );
}

function History({ scope, offices }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const [days, setDays] = useState(30);
  const office = offices.find((o) => String(o.id) === scope);
  const q = useQuery({
    queryKey: ['jewellery-rates', 'history', scope, days],
    queryFn: async () => {
      const p = new URLSearchParams({ location_id: office ? String(office.id) : COMPANY, from: since(days), page_size: '200' });
      return (await api(`/jewellery/rates?${p}`)).data;
    },
  });
  const data = useMemo(() => q.data ?? [], [q.data]);
  // Series by karat, coloured by a fixed slot (default karats first), so a filter never repaints.
  const { series, points, currency } = useMemo(() => {
    const order = [...DEFAULT_KARATS.map(key)];
    for (const r of data) if (!order.includes(key(r))) order.push(key(r));
    const present = order.filter((k) => data.some((r) => key(r) === k && r.sell_rate_per_g != null)).slice(0, 8);
    const pts = [...data]
      .reverse()
      .filter((r) => r.sell_rate_per_g != null && present.includes(key(r)))
      .map((r) => ({ label: dateTime(r.effective_at), [key(r).replace('|', '_')]: Number(r.sell_rate_per_g) }));
    return {
      series: present.map((k) => {
        const [metal, purity] = k.split('|');
        return { key: k.replace('|', '_'), label: `${purity} ${t(`metal.${metal}`)}`, slot: order.indexOf(k) };
      }),
      points: pts,
      currency: data[0]?.currency_code ?? office?.currency_code ?? '',
    };
  }, [data, office, t]);
  const columns = [
    { key: 'date', label: t('metal.col.dateTime'), className: 'tabular-nums', render: (r) => `${shortDate(r.effective_at)} • ${new Date(r.effective_at).toLocaleTimeString(i18n.resolvedLanguage === 'fr' ? 'fr-FR' : 'en-US', { hour: '2-digit', minute: '2-digit' })}` },
    { key: 'karat', label: t('metal.col.karat'), render: (r) => `${r.purity_name} ${t(`metal.${r.metal}`)}` },
    ...FIELDS.map((f) => ({ key: f, label: t(`metal.short.${f}`), className: 'text-right tabular-nums', render: (r) => fmt(r[f]) })),
    { key: 'by', label: t('rates.enteredBy'), tablet: false, render: (r) => (r.created_by ? `${r.created_by.first_name} ${r.created_by.last_name}` : '—') },
  ];
  return (
    <section className="space-y-4 rounded-lg border bg-card p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">{t('metal.history')}</h2>
          <p className="text-sm text-muted-foreground">{t('metal.jewelHistoryHint', { currency })}</p>
        </div>
        <RangePicker value={days} onChange={setDays} />
      </div>
      <RateChart title={t('metal.jewelChartTitle', { currency, days })} series={series} rows={points} empty={t('metal.noHistory')} />
      <Table columns={columns} rows={all ? data : data.slice(0, 10)} loading={q.isPending} empty={t('metal.noHistory')} />
      {data.length > 10 && (
        <Button variant="ghost" size="sm" onClick={() => setAll(!all)}>
          {all ? t('metal.showLess') : t('metal.showAll', { count: data.length })}
        </Button>
      )}
    </section>
  );
}

export default function JewelleryRates() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { seesAll } = useOffice();
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: seesAll, staleTime: 5 * 60_000 });
  const base = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data });
  const list = seesAll ? (offices.data ?? []) : user.location ? [user.location] : [];
  // company rates default to the currency the latest one was entered in (else the base currency)
  const latest = useQuery({ queryKey: ['jewellery-rates', 'company-latest'], queryFn: async () => (await api('/jewellery/rates?location_id=company&page_size=1')).data?.[0] ?? null, enabled: seesAll });
  const [scope, setScope] = useState(() => (seesAll ? COMPANY : String(user.location?.id ?? COMPANY)));
  const manage = can(user, 'jewellery', 'jewellery.rates.manage');
  if (base.isPending) return null;
  const hasBase = (base.data ?? []).some((c) => c.is_base);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('nav.metal-rates')}</h1>
        <p className="text-sm text-muted-foreground">{t('metal.jewelIntro')}</p>
      </div>
      {hasBase ? (
        <>
          <RateSheet scope={scope} setScope={setScope} offices={list} seesAll={seesAll} manage={manage} currencies={(base.data ?? []).filter((c) => c.is_active)} companyCurrency={latest.data?.currency_code ?? (base.data ?? []).find((c) => c.is_base)?.code} />
          <History scope={scope} offices={list} />
        </>
      ) : (
        <p className="rounded-xl border border-dashed p-10 text-center text-sm text-muted-foreground">{t('metal.noBase')}</p>
      )}
    </div>
  );
}
