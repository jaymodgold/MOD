import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchSelect, partyOptionsOf } from '@/components/search-select';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { grams, pctFromPpt, ppt } from '@/lib/format';
import { Field } from '../setup/common';
import { Segmented } from '../rates/chart';
import { useOunceGrams } from '@/lib/ounce';
import { groupBars, pureOf, totalsOf, W3 } from './rules';
import { DateInput } from '@/components/date-input';

// New / edit purity report (B15), a full page: customer, office, metal, date, agreed purity, then
// the bars with the buyer's weight typed per row. Bars come from a picker grouped by reception,
// the customer's own first (ticked at first). Pure g shows as soon as weight and lab purity exist.

function Pick({ id, value, onChange, options, placeholder, invalid }) {
  return (
    <Select value={value || undefined} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger id={id} className="w-full" aria-invalid={invalid}>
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

const barRow = (b) => ({ reception_item_id: b.id, bar: b, purity_pct: b.lab?.purity_pct ?? null, buyer_weight_g: '' });

function BarPicker({ open, onClose, onAdd, query, partyId, taken }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [openIds, setOpenIds] = useState([]);
  const [ticked, setTicked] = useState(null);
  const q = useQuery({ queryKey: ['purity', 'bars', query], queryFn: async () => (await api(`/bullion/lab/purity-reports/bars?${new URLSearchParams(query)}`)).data, enabled: open });
  const free = (q.data ?? []).filter((b) => !taken.includes(b.id));
  const groups = groupBars(free, partyId).filter((g) => !search || g.reception_no.toLowerCase().includes(search.toLowerCase()) || g.party.name.toLowerCase().includes(search.toLowerCase()));
  // Until the user ticks something, the customer's own bars are ticked.
  const chosen = ticked ?? free.filter((b) => String(b.reception.party.id) === String(partyId)).map((b) => b.id);
  const picked = free.filter((b) => chosen.includes(b.id));
  const weight = picked.reduce((a, b) => a + Number(b.declared_gross_weight_g ?? 0), 0);
  const toggle = (ids, on) => setTicked(on ? [...new Set([...chosen, ...ids])] : chosen.filter((x) => !ids.includes(x)));
  const close = () => (setTicked(null), setSearch(''), onClose());
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="flex max-h-[90svh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b p-5">
          <DialogTitle className="text-xl">{t('invoices.pickBars')}</DialogTitle>
          <DialogDescription>{t('purity.pickHint')}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          <Input aria-label={t('purity.searchBars')} placeholder={t('purity.searchBars')} value={search} onChange={(e) => setSearch(e.target.value)} />
          {q.isPending ? (
            <Skeleton className="h-32" />
          ) : groups.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('invoices.noOpenBars')}</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {groups.map((g) => {
                const ids = g.bars.map((b) => b.id);
                const n = ids.filter((id) => chosen.includes(id)).length;
                const expanded = openIds.includes(g.id);
                return (
                  <li key={g.id}>
                    <div className="flex items-center gap-3 p-3">
                      <Checkbox aria-label={t('invoices.tickReception', { no: g.reception_no })} checked={n === ids.length ? true : n ? 'indeterminate' : false} onCheckedChange={(v) => toggle(ids, !!v)} />
                      <button type="button" className="flex flex-1 items-center gap-2 text-left" aria-expanded={expanded} onClick={() => setOpenIds(expanded ? openIds.filter((x) => x !== g.id) : [...openIds, g.id])}>
                        {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                        <span className="font-medium">{g.reception_no}</span>
                        <span className="text-sm text-muted-foreground">· {g.party.name}</span>
                        <span className="ml-auto text-sm text-muted-foreground">{t('purity.ticked', { n, count: ids.length })}</span>
                      </button>
                    </div>
                    {expanded && (
                      <ul className="space-y-1 px-3 pb-3 pl-12">
                        {g.bars.map((b) => (
                          <li key={b.id} className="flex items-center gap-3 text-sm">
                            <Checkbox id={`pb-${b.id}`} checked={chosen.includes(b.id)} onCheckedChange={(v) => toggle([b.id], !!v)} />
                            <label htmlFor={`pb-${b.id}`} className="flex flex-1 justify-between gap-2">
                              <span>{t('bars.ref', { n: b.line_no })}</span>
                              <span className="tabular-nums text-muted-foreground">
                                {grams(b.declared_gross_weight_g)} g · {b.lab ? `${Number(b.lab.purity_pct)}%` : t('purity.noLab')}
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <DialogFooter className="mx-0 mb-0 flex-row flex-wrap items-center justify-end gap-2 border-t p-4">
          <span className="mr-auto text-sm text-muted-foreground tabular-nums">{t('purity.pickedTotal', { count: picked.length, g: grams(weight) })}</span>
          <Button variant="outline" onClick={close}>
            {t('setup.cancel')}
          </Button>
          <Button disabled={!picked.length} onClick={() => (onAdd(picked), close())}>
            {t('purity.addPicked', { count: picked.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Editor({ report }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isNew = !report;
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const [v, setV] = useState(() => ({
    party_id: report ? String(report.party.id) : '',
    location_id: report ? String(report.location.id) : allOffices ? '' : String(user?.location?.id ?? ''),
    metal: report?.metal ?? 'gold',
    report_date: report ? report.report_date.slice(0, 10) : '',
    agreed_purity_ppt: report?.agreed_purity_pct != null ? String(ppt(report.agreed_purity_pct)) : '', // typed in per mille
    remarks: report?.remarks ?? '',
  }));
  const [rows, setRows] = useState(() =>
    (report?.items ?? []).map((i) => ({ reception_item_id: i.reception_item_id, bar: { ...i.piece, reception: i.reception }, purity_pct: i.purity_pct, buyer_weight_g: i.buyer_weight_g ?? '' })),
  );
  const [picking, setPicking] = useState(false);
  const [errors, setErrors] = useState({});
  const parties = useQuery({ queryKey: ['parties', 'pick'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices && isNew });
  const set = (f) => (x) => (setV({ ...v, [f]: x?.target ? x.target.value : x }), setErrors({ ...errors, [f]: null }));
  const setRow = (i, w) => setRows(rows.map((r, n) => (n === i ? { ...r, buyer_weight_g: w.replace(',', '.') } : r)));
  const oz = useOunceGrams();
  const tot = totalsOf(rows, oz);
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => (isNew ? api('/bullion/lab/purity-reports', { method: 'POST', body }) : api(`/bullion/lab/purity-reports/${report.id}`, { method: 'PUT', body })),
    onSuccess: (res) => {
      toast.success(t(isNew ? 'purity.created' : 'purity.saved', { no: res.data.report_no }));
      qc.invalidateQueries({ queryKey: ['purity'] });
      qc.setQueryData(['purity', 'one', String(res.data.id)], res.data);
      navigate(`/bullion/lab/purity/${res.data.id}`);
    },
    onError: (e) => setErrors({ form: e.fields?.[0]?.message ?? e.message }),
  });
  const submit = (e) => {
    e.preventDefault();
    const err = {};
    if (!v.party_id) err.party_id = t('purity.pickCustomer');
    if (isNew && !v.location_id) err.location_id = t('departments.pickOffice');
    if (v.agreed_purity_ppt && (!/^\d{1,4}([.,]\d{1,2})?$/.test(v.agreed_purity_ppt) || Number(v.agreed_purity_ppt.replace(',', '.')) > 1000)) err.agreed_purity_ppt = t('purity.badPurity');
    if (!rows.length) err.form = t('purity.needBars');
    if (rows.some((r) => r.buyer_weight_g && (!W3.test(r.buyer_weight_g) || Number(r.buyer_weight_g) <= 0))) err.form = t('purity.badWeight');
    setErrors(err);
    if (Object.values(err).some(Boolean)) return;
    save.mutate({
      party_id: Number(v.party_id),
      ...(isNew && { metal: v.metal, ...(allOffices && { location_id: Number(v.location_id) }) }),
      ...(v.report_date && { report_date: v.report_date }),
      agreed_purity_pct: v.agreed_purity_ppt ? pctFromPpt(v.agreed_purity_ppt.replace(',', '.')) : null,
      remarks: v.remarks.trim() || null,
      items: rows.map((r) => ({ reception_item_id: r.reception_item_id, buyer_weight_g: r.buyer_weight_g || null })),
    });
  };
  const partyOptions = (parties.data ?? []).filter((p) => p.approval_status !== 'rejected' && p.party_type !== 'supplier').map((p) => partyOptionsOf([p])[0]);
  if (report && !partyOptions.some((o) => o.value === String(report.party.id))) partyOptions.push({ value: String(report.party.id), label: report.party.name });
  const back = isNew ? '/bullion/lab?tab=purity' : `/bullion/lab/purity/${report.id}`;

  return (
    <form noValidate onSubmit={submit} className="space-y-6">
      <Link to={back} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
        <ArrowLeft className="size-4" /> {isNew ? t('purity.title') : report.report_no}
      </Link>
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">{isNew ? t('purity.new') : t('purity.edit', { no: report.report_no })}</h1>

      <section className="grid gap-4 rounded-lg border bg-card shadow-sm p-5 sm:grid-cols-2 lg:grid-cols-3">
        <Field id="party_id" label={t('invoices.customer')} error={errors.party_id}>
          <SearchSelect id="party_id" value={v.party_id} onChange={set('party_id')} options={partyOptions} placeholder={t('purity.pickCustomer')} invalid={!!errors.party_id} />
        </Field>
        {allOffices && (
          <Field id="location_id" label={t('reception.office')} error={errors.location_id} hint={isNew ? undefined : t('reception.fixed')}>
            {isNew ? (
              <Pick id="location_id" value={v.location_id} onChange={(x) => (set('location_id')(x), setRows([]))} options={(offices.data ?? []).map((o) => ({ value: String(o.id), label: `${o.name} (${o.code})` }))} placeholder={t('departments.pickOffice')} invalid={!!errors.location_id} />
            ) : (
              <Input id="location_id" value={report.location.name} disabled readOnly />
            )}
          </Field>
        )}
        <Field id="metal" label={t('reception.metal')} hint={isNew ? undefined : t('reception.fixed')}>
          {isNew ? (
            <Segmented value={v.metal} onChange={(x) => (set('metal')(x), setRows([]))} options={['gold', 'silver'].map((m) => ({ value: m, label: t(`metal.${m}`) }))} label={t('reception.metal')} />
          ) : (
            <Input id="metal" value={t(`metal.${report.metal}`)} disabled readOnly />
          )}
        </Field>
        <Field id="report_date" label={t('invoices.date')} hint={t('purity.dateHint')}>
          <DateInput id="report_date" value={v.report_date} onChange={set('report_date')} />
        </Field>
        <Field id="agreed_purity_ppt" label={t('purity.agreed')} error={errors.agreed_purity_ppt ?? errors.agreed_purity_pct} hint={t('purity.agreedHint')}>
          <Input id="agreed_purity_ppt" inputMode="decimal" value={v.agreed_purity_ppt} onChange={set('agreed_purity_ppt')} aria-invalid={!!(errors.agreed_purity_ppt ?? errors.agreed_purity_pct)} />
        </Field>
        <Field id="remarks" label={t('reception.remarks')} className="sm:col-span-2 lg:col-span-1">
          <Textarea id="remarks" rows={2} value={v.remarks} onChange={set('remarks')} />
        </Field>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t('bars.title')}</h2>
          <Button type="button" variant="outline" disabled={!v.location_id} onClick={() => setPicking(true)}>
            <Plus /> {t('invoices.addBars')}
          </Button>
        </div>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t('bars.refCol')}</th>
                <th className="px-3 py-2 font-medium">{t('reception.supplier')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('bars.weight')}</th>
                <th className="px-3 py-2 font-medium">{t('purity.buyerWeight')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('purity.purity')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('bars.pure')}</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                    {t('purity.noBars')}
                  </td>
                </tr>
              )}
              {rows.map((r, i) => {
                const ref = `${r.bar.reception.reception_no} · ${t('bars.ref', { n: r.bar.line_no })}`;
                const pure = pureOf(r.buyer_weight_g, r.purity_pct);
                return (
                  <tr key={r.reception_item_id}>
                    <td className="px-3 py-2 whitespace-nowrap">{ref}</td>
                    <td className="px-3 py-2">{r.bar.reception.party.name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{grams(r.bar.declared_gross_weight_g)}</td>
                    <td className="px-3 py-1.5">
                      <Input aria-label={t('purity.buyerWeightOf', { ref })} className="h-8 w-28" inputMode="decimal" value={r.buyer_weight_g} onChange={(e) => setRow(i, e.target.value)} />
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.purity_pct == null ? <span className="text-muted-foreground">{t('purity.noLab')}</span> : `${Number(r.purity_pct)}%`}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{pure == null ? '—' : grams(pure)}</td>
                    <td className="px-1 py-1 text-right">
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={t('purity.removeBar', { ref })} onClick={() => setRows(rows.filter((_, n) => n !== i))}>
                        <Trash2 />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {rows.length > 0 && (
              <tfoot className="border-t bg-muted/30 font-medium">
                <tr>
                  <td className="px-3 py-2" colSpan={3}>
                    {t('purity.barCount', { count: rows.length })}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{grams(tot.weight)} g</td>
                  <td />
                  <td className="px-3 py-2 text-right tabular-nums">{grams(tot.pure)} g</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        {tot.missing > 0 && rows.length > 0 && <p className="text-sm text-muted-foreground">{t('purity.pendingNote', { count: tot.missing })}</p>}
      </section>

      {errors.form && (
        <p role="alert" className="text-sm text-destructive">
          {errors.form}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => navigate(back)}>
          {t('setup.cancel')}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {isNew ? t('purity.create') : t('setup.save')}
        </Button>
      </div>

      <BarPicker
        open={picking}
        onClose={() => setPicking(false)}
        onAdd={(bars) => setRows([...rows, ...bars.map(barRow)])}
        query={{ metal: isNew ? v.metal : report.metal, location_id: v.location_id, ...(report && { except_report_id: report.id }) }}
        partyId={v.party_id}
        taken={rows.map((r) => r.reception_item_id)}
      />
    </form>
  );
}

export default function PurityForm() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['purity', 'one', id], queryFn: async () => (await api(`/bullion/lab/purity-reports/${id}`)).data, enabled: !!id });
  if (id && q.isPending) return <Skeleton className="h-60" />;
  return <Editor key={id ?? 'new'} report={id ? q.data : null} />;
}
