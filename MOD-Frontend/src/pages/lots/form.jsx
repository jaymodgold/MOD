import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchSelect, partyOptionsOf } from '@/components/search-select';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { money, ounces } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Field } from '../setup/common';
import { Segmented } from '../rates/chart';
import { check, totalsOf } from './rules';

// New and edit metal lot (B21), a page: office, metal, date, currency; then the rate lines (ounces
// at a rate per ounce, as many as needed) and the parties the lot is shared with. Totals show
// while typing. Office and metal are fixed once saved.

const blankLine = () => ({ weight_oz: '', rate_per_oz: '', note: '' });
const blankParty = () => ({ party_id: '', weight_oz: '', note: '' });
const day = (v) => (v ? String(v).slice(0, 10) : '');

function Pick({ id, value, onChange, options, placeholder, disabled }) {
  return (
    <Select value={value || undefined} onValueChange={(v) => v && onChange(v)} disabled={disabled}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Cell({ error, children }) {
  return (
    <td className="px-2 py-2 align-top">
      {children}
      {error && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </td>
  );
}

export default function LotForm() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const existing = useQuery({ queryKey: ['lots', 'one', id], queryFn: async () => (await api(`/bullion/metal-lots/${id}`)).data, enabled: !isNew });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices && isNew });
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data });
  const parties = useQuery({ queryKey: ['parties', 'pick'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data });

  if (!isNew && existing.isPending) return <Skeleton className="h-60" />;
  if (!isNew && (existing.isError || existing.data.status !== 'open')) {
    return (
      <div className="space-y-4">
        <Link to="/bullion/metal-lots" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {t('lot.title')}
        </Link>
        <p className="text-muted-foreground">{t('lot.notFound')}</p>
      </div>
    );
  }
  return (
    <Editor
      key={id ?? 'new'}
      t={t}
      user={user}
      lot={existing.data}
      allOffices={allOffices}
      offices={offices.data ?? []}
      currencies={(currencies.data ?? []).filter((c) => c.is_active !== false)}
      parties={parties.data ?? []}
      onDone={(lot, created) => {
        qc.invalidateQueries({ queryKey: ['lots'] });
        toast.success(created ? t('lot.created', { no: lot.lot_no }) : t('lot.saved'));
        navigate(`/bullion/metal-lots/${lot.id}`);
      }}
      navigate={navigate}
    />
  );
}

function Editor({ t, user, lot, allOffices, offices, currencies, parties, onDone, navigate }) {
  const isNew = !lot;
  const [v, setV] = useState(() => ({
    location_id: lot ? String(lot.location.id) : allOffices ? '' : String(user?.location?.id ?? ''),
    metal: lot?.metal ?? 'gold',
    lot_date: day(lot?.lot_date),
    currency_code: lot?.currency_code ?? '',
    remarks: lot?.remarks ?? '',
  }));
  const [lines, setLines] = useState(() => (lot ? lot.lines.map((l) => ({ weight_oz: l.weight_oz, rate_per_oz: l.rate_per_oz, note: l.note ?? '' })) : [blankLine()]));
  const [shares, setShares] = useState(() => (lot ? lot.parties.map((p) => ({ party_id: String(p.party.id), weight_oz: p.weight_oz, note: p.note ?? '' })) : []));
  const [errors, setErrors] = useState({ lines: {}, parties: {}, form: null });
  const [head, setHead] = useState({});
  const tot = totalsOf(lines, shares);
  const cur = v.currency_code || offices.find((o) => String(o.id) === v.location_id)?.currency_code || lot?.currency_code || user?.location?.currency_code || '';

  const setLine = (i, f) => (e) => setLines(lines.map((l, k) => (k === i ? { ...l, [f]: e.target.value } : l)));
  const setShare = (i, f) => (x) => setShares(shares.map((p, k) => (k === i ? { ...p, [f]: x?.target ? x.target.value : x } : p)));

  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => (isNew ? api('/bullion/metal-lots', { method: 'POST', body: { ...body, metal: v.metal, ...(allOffices && { location_id: Number(v.location_id) }) } }) : api(`/bullion/metal-lots/${lot.id}`, { method: 'PUT', body })),
    onSuccess: (res) => onDone(res.data, isNew),
    onError: (e) => setErrors((o) => ({ ...o, form: e.fields?.[0]?.message ?? e.message })),
  });
  const submit = (e) => {
    e.preventDefault();
    const h = {};
    if (isNew && allOffices && !v.location_id) h.location_id = t('departments.pickOffice');
    setHead(h);
    const { err, ok } = check(lines, shares, t);
    setErrors(err);
    if (!ok || Object.keys(h).length) return;
    save.mutate({
      ...(v.lot_date && { lot_date: v.lot_date }),
      ...(v.currency_code && { currency_code: v.currency_code }),
      remarks: v.remarks.trim() || null,
      lines: lines.map((l) => ({ weight_oz: l.weight_oz.trim(), rate_per_oz: l.rate_per_oz.trim(), note: l.note.trim() || null })),
      parties: shares.map((p) => ({ party_id: Number(p.party_id), weight_oz: p.weight_oz.trim(), note: p.note.trim() || null })),
    });
  };
  const partyOpts = partyOptionsOf(parties.filter((p) => p.approval_status !== 'rejected'));
  for (const s of shares) if (s.party_id && !partyOpts.some((o) => o.value === s.party_id)) partyOpts.push({ value: s.party_id, label: lot?.parties.find((p) => String(p.party.id) === s.party_id)?.party.name ?? s.party_id });
  const over = tot.free < 0;
  const th = 'px-2 py-2 font-medium';

  return (
    <form noValidate onSubmit={submit} className="space-y-6">
      <Link to={isNew ? '/bullion/metal-lots' : `/bullion/metal-lots/${lot.id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
        <ArrowLeft className="size-4" /> {isNew ? t('lot.title') : lot.lot_no}
      </Link>
      <h1 className="text-2xl font-semibold tracking-tight">{isNew ? t('lot.new') : `${t('lot.edit')} · ${lot.lot_no}`}</h1>

      <section className="grid gap-4 rounded-lg border bg-card p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-3">
        {allOffices && (
          <Field id="location_id" label={t('reception.office')} error={head.location_id}>
            <Pick id="location_id" disabled={!isNew} value={v.location_id} onChange={(x) => setV({ ...v, location_id: x, currency_code: '' })} options={isNew ? offices.map((o) => ({ value: String(o.id), label: `${o.name} (${o.code})` })) : [{ value: v.location_id, label: lot.location.name }]} placeholder={t('departments.pickOffice')} />
          </Field>
        )}
        <Field id="metal" label={t('reception.metal')}>
          {isNew ? <Segmented value={v.metal} onChange={(x) => setV({ ...v, metal: x })} options={['gold', 'silver'].map((m) => ({ value: m, label: t(`metal.${m}`) }))} label={t('reception.metal')} /> : <p className="py-2 text-sm font-medium">{t(`metal.${v.metal}`)}</p>}
        </Field>
        <Field id="lot_date" label={t('lot.date')} hint={isNew ? t('lot.dateHint') : undefined}>
          <Input id="lot_date" type="date" value={v.lot_date} onChange={(e) => setV({ ...v, lot_date: e.target.value })} />
        </Field>
        <Field id="currency_code" label={t('lot.currency')} hint={t('lot.currencyHint')}>
          <Pick id="currency_code" value={v.currency_code} onChange={(x) => setV({ ...v, currency_code: x })} options={currencies.map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` }))} placeholder={cur || t('lot.currency')} />
        </Field>
        <Field id="remarks" label={t('reception.remarks')} className="sm:col-span-2">
          <Textarea id="remarks" rows={2} value={v.remarks} onChange={(e) => setV({ ...v, remarks: e.target.value })} />
        </Field>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t('lot.rates')}</h2>
          <Button type="button" variant="outline" onClick={() => setLines([...lines, blankLine()])}>
            <Plus /> {t('lot.addRate')}
          </Button>
        </div>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className={cn(th, 'w-10')}>#</th>
                <th className={th}>{t('lot.oz')}</th>
                <th className={th}>{t('lot.rate')}</th>
                <th className={cn(th, 'text-right')}>{t('lot.value')}</th>
                <th className={th}>{t('lot.note')}</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {lines.map((l, i) => {
                const e = errors.lines[i] ?? {};
                const value = Number(l.weight_oz) * Number(l.rate_per_oz);
                return (
                  <tr key={i}>
                    <td className="px-2 py-2 align-top text-muted-foreground">{i + 1}</td>
                    <Cell error={e.weight_oz}>
                      <Input aria-label={`${t('lot.oz')} ${i + 1}`} inputMode="decimal" className="text-right tabular-nums" value={l.weight_oz} onChange={setLine(i, 'weight_oz')} aria-invalid={!!e.weight_oz} />
                    </Cell>
                    <Cell error={e.rate_per_oz}>
                      <Input aria-label={`${t('lot.rate')} ${i + 1}`} inputMode="decimal" className="text-right tabular-nums" value={l.rate_per_oz} onChange={setLine(i, 'rate_per_oz')} aria-invalid={!!e.rate_per_oz} />
                    </Cell>
                    <td className="px-2 py-2 text-right align-top tabular-nums">
                      <span className="inline-block py-1.5">{value > 0 ? money(value) : '—'}</span>
                    </td>
                    <Cell>
                      <Input aria-label={`${t('lot.note')} ${i + 1}`} value={l.note} onChange={setLine(i, 'note')} />
                    </Cell>
                    <td className="px-1 py-2 align-top">
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={t('lot.removeRate', { n: i + 1 })} disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, k) => k !== i))}>
                        <Trash2 />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t bg-muted/30 font-medium">
              <tr>
                <td className="px-2 py-2" />
                <td className="px-2 py-2 text-right tabular-nums">{ounces(tot.oz)}</td>
                <td className="px-2 py-2 text-right tabular-nums" title={t('lot.avgRate')}>
                  {tot.oz ? ounces(tot.average) : '—'}
                </td>
                <td className="px-2 py-2 text-right tabular-nums">{cur ? money(tot.value, cur) : money(tot.value)}</td>
                <td colSpan={2} className="px-2 py-2 text-xs font-normal text-muted-foreground">
                  {t('lot.totals')} · {t('lot.avgRate')}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">{t('lot.shares')}</h2>
            <p className="text-sm text-muted-foreground">{t('lot.sharesHint')}</p>
          </div>
          <Button type="button" variant="outline" onClick={() => setShares([...shares, blankParty()])}>
            <Plus /> {t('lot.addParty')}
          </Button>
        </div>
        {shares.length > 0 && (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>{t('lot.party')}</th>
                  <th className={cn(th, 'w-44')}>{t('lot.partyShare')}</th>
                  <th className={th}>{t('lot.note')}</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {shares.map((p, i) => {
                  const e = errors.parties[i] ?? {};
                  const name = partyOpts.find((o) => o.value === p.party_id)?.label ?? '';
                  return (
                    <tr key={i}>
                      <Cell error={e.party_id}>
                        <SearchSelect id={`share_party_${i}`} ariaLabel={`${t('lot.party')} ${i + 1}`} value={p.party_id} onChange={setShare(i, 'party_id')} options={partyOpts} placeholder={t('lot.pickParty')} invalid={!!e.party_id} />
                      </Cell>
                      <Cell error={e.weight_oz}>
                        <div className="flex gap-1">
                          <Input aria-label={`${t('lot.partyShare')} ${i + 1}`} inputMode="decimal" className="text-right tabular-nums" value={p.weight_oz} onChange={setShare(i, 'weight_oz')} aria-invalid={!!e.weight_oz} />
                          {tot.free > 0 && !p.weight_oz && (
                            <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" title={t('lot.giveRest')} onClick={() => setShare(i, 'weight_oz')(String(tot.free))}>
                              {t('lot.giveRest')}
                            </Button>
                          )}
                        </div>
                      </Cell>
                      <Cell>
                        <Input aria-label={`${t('lot.note')} ${t('lot.party')} ${i + 1}`} value={p.note} onChange={setShare(i, 'note')} />
                      </Cell>
                      <td className="px-1 py-2 align-top">
                        <Button type="button" variant="ghost" size="icon-sm" aria-label={t('lot.removeParty', { name: name || i + 1 })} onClick={() => setShares(shares.filter((_, k) => k !== i))}>
                          <Trash2 />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <dl className="flex flex-wrap gap-x-8 gap-y-1 text-sm">
          <div className="flex gap-2">
            <dt className="text-muted-foreground">{t('lot.linked')}</dt>
            <dd className="font-medium tabular-nums">{ounces(tot.linked)} {t('lot.ozShort')}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-muted-foreground">{t('lot.free')}</dt>
            <dd className={cn('font-medium tabular-nums', over && 'text-destructive')}>{ounces(tot.free)} {t('lot.ozShort')}</dd>
          </div>
        </dl>
      </section>

      {errors.form && (
        <p role="alert" className="text-sm text-destructive">
          {errors.form}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => navigate(isNew ? '/bullion/metal-lots' : `/bullion/metal-lots/${lot.id}`)}>
          {t('setup.cancel')}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {isNew ? t('lot.create') : t('lot.save')}
        </Button>
      </div>
    </form>
  );
}
