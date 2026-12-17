import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { useOffice } from '@/layout/use-office';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { usePhone } from '@/lib/use-media';
import { Table } from '../setup/common';
import { RangePicker, RateChart, Segmented } from './chart';
import { GRAMS_PER_UNIT, since } from './series';

// Bullion metal rates from the Stitch design ("MOD Gold — Bullion metal rates"). Rates are never
// edited: a newer row replaces an older one. An office rate is in the office's currency; the
// company rate can be in any currency and applies to offices that use it.

const COMPANY = 'company';
const METALS = [
  { metal: 'gold', fineness: '999.9' },
  { metal: 'silver', fineness: '999.0' },
];
const OLD_UNITS = ['ounce', 'tola', 'kg'];
const RATE_RE = /^\d+(\.\d{1,4})?$/;
const fmt = (n, d = 2) => Number(n).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });

// The rate is typed for a weight type from Setup (a number of grams), or for 1 gram. Choice values:
// 'gram', 'w<id>' (a weight type) and, only while no weight type exists, the old units. The rate per
// gram is the typed rate divided by the grams of the choice.
const gramsOf = (choice, weights) => (choice.startsWith('w') ? Number(weights.find((w) => 'w' + w.id === choice)?.weight_g ?? 1) : GRAMS_PER_UNIT[choice]);

function useWeights() {
  return useQuery({ queryKey: ['weight-types', 'active'], queryFn: async () => (await api('/weight-types?status=active&page_size=200')).data, staleTime: 60_000 });
}

function useScopes() {
  const { user } = useAuth();
  const { seesAll } = useOffice();
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: seesAll, staleTime: 5 * 60_000 });
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data });
  const list = seesAll ? (offices.data ?? []) : user.location ? [user.location] : [];
  // company rates default to the currency the latest one was entered in (else the base currency)
  const latest = useQuery({ queryKey: ['bullion-rates', 'company-latest'], queryFn: async () => (await api('/bullion/metal-rates?location_id=company&page_size=1')).data?.[0] ?? null, enabled: seesAll });
  const base = (currencies.data ?? []).find((c) => c.is_base)?.code;
  return { offices: list, seesAll, currencies: (currencies.data ?? []).filter((c) => c.is_active), loading: currencies.isPending, companyCurrency: latest.data?.currency_code ?? base };
}

/** The newest rate for one metal in a scope + currency (for "Last rate / Change"). */
function useLast(metal, scope, currency) {
  return useQuery({
    queryKey: ['bullion-rates', 'last', metal, scope, currency],
    queryFn: async () => {
      const p = new URLSearchParams({ metal, location_id: scope, currency_code: currency, page_size: '1' });
      return (await api(`/bullion/metal-rates?${p}`)).data[0] ?? null;
    },
    enabled: !!currency,
  });
}

function SheetRow({ m, scope, currency, row, onChange, readOnly, card, weights }) {
  const { t } = useTranslation();
  const last = useLast(m.metal, scope, currency).data;
  // Compare in the unit being typed, through the per-gram value.
  const g = gramsOf(row.unit, weights);
  const lastBuy = last ? Number(last.buy_per_gram) * g : null;
  const lastSell = last ? Number(last.sell_per_gram) * g : null;
  const diff = (typed, prev) => (RATE_RE.test(typed) && prev != null ? Number(typed) - prev : null);
  const dBuy = diff(row.buy, lastBuy);
  const dSell = diff(row.sell, lastSell);
  const sign = (d) => (d > 0 ? '+' : '') + fmt(d);
  const name = t(`metal.${m.metal}`);

  const metal = (
    <>
      <p className="font-medium">{name}</p>
      <p className="text-xs text-muted-foreground">{t('metal.fine', { f: m.fineness })}</p>
    </>
  );
  const unit = (
    <Select value={row.unit} onValueChange={(v) => onChange({ ...row, unit: v })} disabled={readOnly}>
      <SelectTrigger className="w-44" aria-label={t('metal.unitFor', { metal: name })}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="gram">{t('metal.units.gram')}</SelectItem>
        {weights.map((w) => (
          <SelectItem key={w.id} value={'w' + w.id}>
            {w.name} ({fmt(w.weight_g, 4).replace(/\.?0+$/, '')} g)
          </SelectItem>
        ))}
        {!weights.length &&
          OLD_UNITS.map((u) => (
            <SelectItem key={u} value={u}>
              {t(`metal.units.${u}`)}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
  const input = (k) => (
    <>
      <Input
        inputMode="decimal"
        className={cn('tabular-nums', card ? 'w-full' : 'w-32')}
        aria-label={t(`metal.${k}For`, { metal: name })}
        aria-invalid={!!row[k] && !RATE_RE.test(row[k])}
        value={row[k]}
        disabled={readOnly}
        placeholder={k === 'buy' ? (lastBuy != null ? fmt(lastBuy) : '') : lastSell != null ? fmt(lastSell) : ''}
        onChange={(e) => onChange({ ...row, [k]: e.target.value.trim() })}
      />
      {g !== 1 && RATE_RE.test(row[k]) && Number(row[k]) > 0 && (
        <p className="mt-1 text-xs tabular-nums text-muted-foreground">{t('metal.perGram', { value: fmt(Number(row[k]) / g, 4) })}</p>
      )}
    </>
  );
  const lastRate = last ? (
    <>
      {fmt(lastBuy)} / {fmt(lastSell)}
      <span className="block text-xs">
        {t(`metal.session.${last.rate_session}`)} · {dateTime(last.effective_at)}
      </span>
    </>
  ) : (
    '—'
  );
  const change =
    dBuy == null && dSell == null ? (
      <span className="text-muted-foreground">—</span>
    ) : (
      [dBuy, dSell].map((d, i) => (
        <span key={i} className={cn(d > 0 && 'text-success', d < 0 && 'text-destructive')}>
          {i ? ' / ' : ''}
          {d == null ? '—' : sign(d)}
        </span>
      ))
    );

  // Phone: one card per metal, as in "Bullion metal rates (phone)".
  if (card) {
    return (
      <article className="space-y-3 rounded-lg border p-4">
        <div className="flex items-start justify-between gap-3">
          <div>{metal}</div>
          {unit}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {['buy', 'sell'].map((k) => (
            <label key={k} className="space-y-1 text-sm">
              <span className="block font-medium">
                {t(`metal.col.${k}`)} ({currency})
              </span>
              {input(k)}
            </label>
          ))}
        </div>
        <dl className="grid grid-cols-2 gap-3 text-xs text-muted-foreground">
          <div>
            <dt>{t('metal.col.lastRate')}</dt>
            <dd className="tabular-nums">{lastRate}</dd>
          </div>
          <div>
            <dt>{t('metal.col.change')}</dt>
            <dd className="tabular-nums">{change}</dd>
          </div>
        </dl>
      </article>
    );
  }
  return (
    <tr>
      <td className="px-4 py-3">{metal}</td>
      <td className="px-4 py-3">{unit}</td>
      {['buy', 'sell'].map((k) => (
        <td key={k} className="px-4 py-3">
          {input(k)}
        </td>
      ))}
      <td className="px-4 py-3 text-sm tabular-nums text-muted-foreground">{lastRate}</td>
      <td className="px-4 py-3 text-sm tabular-nums">{change}</td>
    </tr>
  );
}

function RateSheet({ manage, scopes }) {
  const { t } = useTranslation();
  const weights = useWeights().data ?? [];
  const phone = usePhone();
  const qc = useQueryClient();
  const base = scopes.currencies.find((c) => c.is_base)?.code;
  const firstScope = scopes.seesAll ? COMPANY : String(scopes.offices[0]?.id ?? COMPANY);
  const [session, setSession] = useState(() => (new Date().getHours() < 12 ? 'am' : 'pm'));
  const [scope, setScope] = useState(firstScope);
  const [picked, setPicked] = useState(null);
  const office = scopes.offices.find((o) => String(o.id) === scope);
  const currency = office ? office.currency_code : (picked ?? scopes.companyCurrency ?? base);
  const blank = () => Object.fromEntries(METALS.map((m) => [m.metal, { unit: 'gram', buy: '', sell: '' }]));
  const [rows, setRows] = useState(blank);

  const filled = METALS.filter((m) => rows[m.metal].buy || rows[m.metal].sell);
  const bad = filled.some((m) => !RATE_RE.test(rows[m.metal].buy) || !RATE_RE.test(rows[m.metal].sell) || !Number(rows[m.metal].buy) || !Number(rows[m.metal].sell));
  const save = useMutation({
    mutationFn: () =>
      api('/bullion/metal-rates/batch', {
        method: 'POST',
        body: {
          rates: filled.map((m) => ({
            metal: m.metal,
            location_id: office ? office.id : null,
            currency_code: currency,
            rate_unit: rows[m.metal].unit.startsWith('w') ? 'gram' : rows[m.metal].unit,
            ...(rows[m.metal].unit.startsWith('w') && { weight_type_id: Number(rows[m.metal].unit.slice(1)) }),
            rate_session: session,
            buy_rate: rows[m.metal].buy,
            sell_rate: rows[m.metal].sell,
          })),
        },
      }),
    onSuccess: () => {
      toast.success(t('metal.saved'));
      qc.invalidateQueries({ queryKey: ['bullion-rates'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      setRows(blank());
    },
  });

  if (!scopes.loading && !base) return <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">{t('metal.noBase')}</p>;
  return (
    <section className="overflow-hidden rounded-lg border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
        <h2 className="text-base font-semibold">{t('metal.todaySheet')}</h2>
        <div className="flex flex-wrap items-center gap-3">
          <Segmented
            label={t('metal.sessionLabel')}
            value={session}
            onChange={setSession}
            options={['am', 'pm'].map((s) => ({ value: s, label: t(`metal.session.${s}`) }))}
          />
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground" id="scope-label">{t('metal.scope')}</span>
            <Select value={scope} onValueChange={setScope}>
              <SelectTrigger className="w-48" aria-labelledby="scope-label">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {scopes.seesAll && <SelectItem value={COMPANY}>{t('metal.companyRate')}</SelectItem>}
                {scopes.offices.map((o) => (
                  <SelectItem key={o.id} value={String(o.id)}>
                    {o.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground" id="currency-label">{t('rates.currency')}</span>
            <Select value={currency ?? ''} onValueChange={setPicked} disabled={!!office}>
              <SelectTrigger className="w-24" aria-labelledby="currency-label">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {scopes.currencies.map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    {c.code}
                  </SelectItem>
                ))}
                {currency && !scopes.currencies.some((c) => c.code === currency) && <SelectItem value={currency}>{currency}</SelectItem>}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>
      {(() => {
        const rowFor = (m, card) => (
          <SheetRow
            key={m.metal}
            m={m}
            card={card}
            scope={office ? String(office.id) : COMPANY}
            currency={currency}
            row={rows[m.metal]}
            readOnly={!manage}
            weights={weights}
            onChange={(r) => setRows({ ...rows, [m.metal]: r })}
          />
        );
        if (phone) return <div className="space-y-3 p-4">{METALS.map((m) => rowFor(m, true))}</div>;
        return (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  {['metal', 'unit', 'buy', 'sell', 'lastRate', 'change'].map((k) => (
                    <th key={k} className="px-4 py-3 font-medium">
                      {t(`metal.col.${k}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">{METALS.map((m) => rowFor(m, false))}</tbody>
            </table>
          </div>
        );
      })()}
      {manage && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3">
          <p className="text-sm text-muted-foreground">{bad ? t('metal.fillBoth') : t('metal.sheetHint', { session: t(`metal.session.${session}`) })}</p>
          <Button disabled={!filled.length || bad || save.isPending} onClick={() => save.mutate()}>
            {t('metal.saveRates')}
          </Button>
        </div>
      )}
    </section>
  );
}

function History({ scopes }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const [days, setDays] = useState(30);
  const [metal, setMetal] = useState('gold');
  const base = scopes.currencies.find((c) => c.is_base)?.code;
  const [scope, setScope] = useState(scopes.seesAll ? COMPANY : String(scopes.offices[0]?.id ?? COMPANY));
  const office = scopes.offices.find((o) => String(o.id) === scope);
  const currency = office ? office.currency_code : (scopes.companyCurrency ?? base);
  const q = useQuery({
    queryKey: ['bullion-rates', 'history', metal, scope, currency, days],
    queryFn: async () => {
      const p = new URLSearchParams({ metal, location_id: scope, currency_code: currency, from: since(days), page_size: '200' });
      return (await api(`/bullion/metal-rates?${p}`)).data;
    },
    enabled: !!currency,
  });
  const data = useMemo(() => q.data ?? [], [q.data]);
  const points = useMemo(
    () =>
      [...data].reverse().map((r) => ({
        label: `${dateTime(r.effective_at)}`,
        buy: Number(r.buy_per_gram),
        sell: Number(r.sell_per_gram),
      })),
    [data],
  );
  const columns = [
    { key: 'date', label: t('metal.col.date'), className: 'tabular-nums', render: (r) => { const d = new Date(r.effective_at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; } },
    { key: 'session', label: t('metal.col.session'), render: (r) => t(`metal.session.${r.rate_session}`) },
    { key: 'metal', label: t('metal.col.metal'), render: (r) => t(`metal.${r.metal}`) },
    { key: 'scope', label: t('metal.scope'), tablet: false, render: (r) => r.location?.name ?? t('metal.companyRate') },
    { key: 'unit', label: t('metal.col.unit'), render: (r) => (r.weight_type ? `${r.weight_type.name} (${fmt(r.rate_weight_g, 4).replace(/\.?0+$/, '')} g)` : t(`metal.units.${r.rate_unit}`)) },
    { key: 'buy', label: t('metal.col.buy'), className: 'text-right tabular-nums', render: (r) => fmt(r.buy_rate, 4) },
    { key: 'sell', label: t('metal.col.sell'), className: 'text-right tabular-nums', render: (r) => fmt(r.sell_rate, 4) },
    { key: 'by', label: t('rates.enteredBy'), tablet: false, render: (r) => (r.created_by ? `${r.created_by.first_name} ${r.created_by.last_name}` : '—') },
  ];
  return (
    <section className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{t('metal.history')}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={scope} onValueChange={setScope}>
            <SelectTrigger className="w-52" aria-label={t('metal.historyScope')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {scopes.seesAll && <SelectItem value={COMPANY}>{t('metal.companyRate')}</SelectItem>}
              {scopes.offices.map((o) => (
                <SelectItem key={o.id} value={String(o.id)}>
                  {o.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <RangePicker value={days} onChange={setDays} />
          <Segmented label={t('metal.col.metal')} value={metal} onChange={setMetal} options={['gold', 'silver'].map((m) => ({ value: m, label: t(`metal.${m}`) }))} />
        </div>
      </div>
      <RateChart
        title={t('metal.chartTitle', { metal: t(`metal.${metal}`), currency, days })}
        series={[
          { key: 'buy', label: t('metal.col.buy'), slot: 0 },
          { key: 'sell', label: t('metal.col.sell'), slot: 1 },
        ]}
        rows={points}
        empty={t('metal.noHistory')}
      />
      <Table columns={columns} rows={all ? data : data.slice(0, 10)} loading={q.isPending && !!currency} empty={t('metal.noHistory')} />
      {data.length > 10 && (
        <Button variant="ghost" size="sm" onClick={() => setAll(!all)}>
          {all ? t('metal.showLess') : t('metal.showAll', { count: data.length })}
        </Button>
      )}
    </section>
  );
}

export default function BullionRates() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const scopes = useScopes();
  const manage = can(user, 'bullion', 'bullion.rates.manage');
  if (scopes.loading) return null;
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t('nav.metal-rates')}</h1>
        <p className="text-sm text-muted-foreground">{t('metal.bullionIntro')}</p>
      </div>
      <RateSheet manage={manage} scopes={scopes} />
      {scopes.currencies.some((c) => c.is_base) && <History scopes={scopes} />}
    </div>
  );
}
