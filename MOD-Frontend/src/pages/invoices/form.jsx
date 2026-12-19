import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeft, Plus, SlidersHorizontal, Sparkles, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DateInput } from '@/components/date-input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchSelect, partyOptionsOf } from '@/components/search-select';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { applyServerErrors } from '@/lib/form';
import { grams, money, toLocalInput } from '@/lib/format';
import { Field } from '../setup/common';
import { Segmented } from '../rates/chart';
import { ImageReadDialog } from '../reception/image-read-dialog';
import { BarPicker } from './picker';
import { RateInput } from './rate-input';
import { StockPicker } from './stock-picker';
import { DEC2, DEC4, badNewBars, barRow, karatOf, lineAmount, newBarRow, rowFine, rowFromLine, stockRow, stockRowFromLine, toLine, toNewBar, toStockLine, totals, withNewBar } from './lines';

// New / edit purchase or sale invoice (B3.2, sales B3.3), a full page. A sale takes company stock
// (stock picker) at the sell rate and adds its fees; the rest works like a purchase.
// Purchase: Ledger style: pick the supplier's bars from
// one or more receptions, type one base (per fine gram) for all of them; each bar shows weight,
// carat agreed → lab, pure grams and amount. Value source, own rate, premium and charges sit under
// "More". Unfixed purchases take a margin % and no rate. Type, metal, pricing and office are
// fixed once saved.

const NONE = '__none';
const blank = { metal: 'gold', pricing_type: 'fixed', location_id: '', party_id: '', currency_code: '', invoice_date: '', base: '', margin_pct: '', provisional_rate_per_g: '', discount_amount: '', other_charges: '', lab_engagement: true, remarks: '' };
const orNull = (v) => (v === '' || v == null ? null : v);
const day = (v) => (v ? String(v).slice(0, 10) : '');

function Pick({ id, value, onChange, options, placeholder, disabled, invalid }) {
  return (
    <Select value={value || undefined} onValueChange={(v) => v && onChange(v === NONE ? '' : v)} disabled={disabled}>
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

function BarLine({ row, i, n, fixed, base, currency, onChange, onRemove, onEnter }) {
  const { t } = useTranslation();
  const [more, setMore] = useState(!!(row.rate || row.premium || row.charges || row.source === 'lab'));
  const b = row.bar;
  const st = row.stock;
  const fine = rowFine(row);
  const amount = fixed ? lineAmount(row, base) : null;
  const typed = !!row.newBar; // a bar typed here: its reception is made with the invoice
  const ref = typed ? t('invoices.newBarRef', { n }) : st ? st.stock_code : `${b.reception.reception_no} · ${t('bars.ref', { n: b.line_no })}`;
  const typeNew = (f) => (e) => onChange(withNewBar(row, { [f]: e.target.value.replace(',', '.') }));
  const set = (f) => (e) => onChange({ ...row, [f]: e.target.value.replace(',', '.') });
  return (
    <>
      <tr className="align-top">
        <td className="px-3 py-2 whitespace-nowrap">
          {ref}
          {row.check && <span className="ml-1 text-amber-700" role="img" aria-label={t('aiRead.check')}>⚠</span>}
        </td>
        <td className="px-3 py-2 text-right tabular-nums">
          {typed ? (
            <Input aria-label={t('invoices.newBarWeight', { n })} className="ml-auto h-8 w-28 text-right tabular-nums" inputMode="decimal" value={row.w} onChange={typeNew('w')} />
          ) : (
            grams(st ? st.net_weight_g : b.declared_gross_weight_g)
          )}
        </td>
        <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
          {typed ? (
            <Input aria-label={t('invoices.newBarCarat', { n })} className="ml-auto h-8 w-20 text-right tabular-nums" inputMode="decimal" value={row.k} onChange={typeNew('k')} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), onEnter?.())} />
          ) : st ? (st.purity_pct == null ? '—' : `${karatOf(st.purity_pct)} K`) : b.declared_karat == null ? '—' : `${Number(b.declared_karat)} K`}
          {b?.lab && <span className="text-muted-foreground"> → {karatOf(b.lab.purity_pct)} K</span>}
        </td>
        <td className="px-3 py-2 text-right tabular-nums">{fine == null ? '—' : grams(fine)}</td>
        {fixed && <td className="px-3 py-2 text-right tabular-nums">{amount == null ? '—' : money(amount, currency)}</td>}
        <td className="px-1 py-1 text-right whitespace-nowrap">
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t('invoices.more', { ref })} aria-expanded={more} onClick={() => setMore(!more)}>
            <SlidersHorizontal />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t('invoices.removeBar', { ref })} onClick={onRemove}>
            <Trash2 />
          </Button>
        </td>
      </tr>
      {more && (
        <tr className="bg-muted/20">
          <td colSpan={fixed ? 6 : 5} className="px-3 py-2">
            <div className="grid gap-3 sm:grid-cols-4">
              {!st && !typed && (
              <Field id={`src-${row.key}`} label={t('invoices.source')}>
                <Pick
                  id={`src-${row.key}`}
                  value={row.source}
                  onChange={(v) => onChange({ ...row, source: v })}
                  options={[
                    { value: 'declared', label: t('invoices.sourceAgreed') },
                    ...(b.lab ? [{ value: 'lab', label: t('invoices.sourceLab') }] : []),
                  ]}
                />
              </Field>
              )}
              {fixed && (
                <Field id={`rate-${i}`} label={t('invoices.ownRate')}>
                  <Input id={`rate-${i}`} inputMode="decimal" placeholder={base || t('invoices.dayRate')} value={row.rate} onChange={set('rate')} />
                </Field>
              )}
              <Field id={`prem-${i}`} label={t('invoices.premium')}>
                <Input id={`prem-${i}`} inputMode="decimal" placeholder="0" value={row.premium} onChange={set('premium')} />
              </Field>
              <Field id={`chg-${i}`} label={t('invoices.charges')}>
                <Input id={`chg-${i}`} inputMode="decimal" placeholder="0" value={row.charges} onChange={set('charges')} />
              </Field>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function InvoiceForm() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isNew = !id;
  const [params] = useSearchParams();
  const back = isNew ? '/bullion/invoices' : `/bullion/invoices/${id}`;
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const [rows, setRows] = useState([]);
  const [fees, setFees] = useState([]);
  const [picking, setPicking] = useState(false);
  const [loaded, setLoaded] = useState(isNew);
  // Bars read from photos or PDFs (new purchase): the files are kept with the reception made by the invoice.
  const [reading, setReading] = useState(false);
  const [readFiles, setReadFiles] = useState([]);
  const [ai, setAi] = useState(null);

  const existing = useQuery({ queryKey: ['invoices', 'one', id], queryFn: async () => (await api(`/bullion/invoices/${id}`)).data, enabled: !isNew });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  const parties = useQuery({ queryKey: ['parties', 'pick'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data });
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data });
  const weights = useQuery({ queryKey: ['weight-types', 'active'], queryFn: async () => (await api('/weight-types?status=active&page_size=200')).data, staleTime: 60_000 }).data ?? [];

  const { register, control, handleSubmit, reset, setError, setValue, formState: { errors } } = useForm({ defaultValues: { ...blank, invoice_date: toLocalInput().slice(0, 10) } }); // a new invoice is dated today
  const [metal, pricing, partyId, locationId, currency, base, discount, other] = useWatch({
    control,
    name: ['metal', 'pricing_type', 'party_id', 'location_id', 'currency_code', 'base', 'discount_amount', 'other_charges'],
  });
  const inv = existing.data;
  const sale = isNew ? params.get('type') === 'sale' : inv?.invoice_type === 'sale';
  const officeId = isNew ? (allOffices ? locationId : String(user?.location?.id ?? '')) : String(inv?.location.id ?? '');

  // A new invoice starts in the currency of its office (the user's own, or the chosen one); the user
  // can change it. Choosing another office goes back to that office's currency.
  const officeCurrency = (allOffices ? (offices.data ?? []).find((o) => String(o.id) === officeId)?.currency_code : user?.location?.currency_code) ?? '';
  const currencyPicked = useRef(false);
  useEffect(() => {
    if (isNew && officeCurrency && !currencyPicked.current) setValue('currency_code', officeCurrency);
  }, [isNew, officeId, officeCurrency, setValue]);

  // On edit: the invoice's own bars (with their lab result) or stock come back from the picker lists.
  const own = useQuery({
    queryKey: ['invoices', 'own', id],
    queryFn: async () =>
      (await api(
        sale
          ? `/bullion/invoices/open-stock?metal=${inv.metal}&location_id=${inv.location.id}&invoice_id=${inv.id}`
          : `/bullion/invoices/open-bars?party_id=${inv.party.id}&metal=${inv.metal}&location_id=${inv.location.id}&invoice_id=${inv.id}`,
      )).data,
    enabled: !!inv?.metal,
  });
  useEffect(() => {
    if (!inv || (inv.metal && !own.data) || loaded) return;
    const metalLines = inv.lines.filter((l) => l.line_type !== 'service');
    const firstRate = metalLines.find((l) => l.rate_per_g != null)?.rate_per_g;
    const b = firstRate == null ? '' : String(Number(firstRate));
    const bars = new Map(sale ? (own.data ?? []).map((x) => [x.id, x]) : (own.data ?? []).flatMap((g) => g.bars.map((x) => [x.id, { ...x, reception: g }])));
    const keyOf = (l) => (sale ? l.inventory_id : l.reception_item_id);
    reset({
      metal: inv.metal, pricing_type: inv.pricing_type, location_id: String(inv.location.id), party_id: String(inv.party.id),
      currency_code: inv.currency_code, invoice_date: day(inv.invoice_date), base: b,
      margin_pct: inv.margin_pct == null ? '' : String(Number(inv.margin_pct)), provisional_rate_per_g: '',
      discount_amount: Number(inv.discount_amount ?? 0) ? String(Number(inv.discount_amount)) : '', other_charges: Number(inv.other_charges ?? 0) ? String(Number(inv.other_charges)) : '',
      lab_engagement: inv.lab_engagement, remarks: inv.remarks ?? '',
    });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time load of the saved lines
    setRows(metalLines.filter((l) => bars.has(keyOf(l))).map((l) => (sale ? stockRowFromLine(l, bars.get(l.inventory_id), b) : rowFromLine(l, bars.get(l.reception_item_id), b))));
    setFees(inv.lines.filter((l) => l.line_type === 'service').map((l) => ({ key: `f${l.id}`, id: l.id, description: l.description ?? '', amount: String(Number(l.amount)) })));
    setLoaded(true);
  }, [inv, own.data, loaded, reset, sale]);

  const fixed = pricing === 'fixed';
  const sum = totals(rows, fees, base, { discount, other, fixed, sale });
  const shownCurrency = currency || inv?.currency_code || '';

  const save = useMutation({
    meta: { silent: true },
    mutationFn: (v) => {
      const newBars = rows.filter((r) => r.newBar);
      const lines = [
        ...rows.filter((r) => !r.newBar).map((r) => (sale ? toStockLine(r, v.metal, v.base, fixed) : toLine(r, v.metal, v.base, fixed))),
        ...fees.map((f) => ({ ...(f.id && { id: f.id }), line_type: 'service', description: f.description.trim(), amount: f.amount })),
      ];
      const header = {
        party_id: Number(v.party_id), currency_code: v.currency_code || undefined,
        invoice_date: v.invoice_date || undefined, discount_amount: orNull(v.discount_amount), other_charges: orNull(v.other_charges),
        remarks: orNull(v.remarks), lines,
        ...(newBars.length && { new_bars: newBars.map((r) => toNewBar(r, v.base, fixed)) }),
        ...(fixed ? (sale ? {} : { lab_engagement: v.lab_engagement }) : { margin_pct: orNull(v.margin_pct), provisional_rate_per_g: orNull(v.provisional_rate_per_g) }),
      };
      if (!isNew) return api(`/bullion/invoices/${id}`, { method: 'PUT', body: header });
      return api('/bullion/invoices', { method: 'POST', body: { ...header, invoice_type: sale ? 'sale' : 'purchase', metal: v.metal, pricing_type: v.pricing_type, ...(allOffices && { location_id: Number(v.location_id) }) } }).then(async (res) => {
        // The loaded files of bars that were completed on the form go with the reception the invoice made.
        for (const f of readFiles) {
          const body = new FormData();
          body.append('table_name', res.data.created_reception ? 'bullion_reception' : 'bullion_invoice');
          body.append('record_id', String(res.data.created_reception ? res.data.created_reception.id : res.data.id));
          body.append('file', f);
          await api('/attachments', { method: 'POST', body }).catch(() => toast.error(t('reception.fileFailed', { name: f.name })));
        }
        return res;
      });
    },
    onSuccess: (res) => {
      if (res.pending_approval) toast.info(t('invoices.editPending'));
      else toast.success(isNew ? t('invoices.created', { no: res.data.invoice_no }) : t('setup.saved'));
      if (res.data?.created_reception) toast.info(t('invoices.receptionCreated', { no: res.data.created_reception.reception_no }));
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['receptions'] });
      navigate(`/bullion/invoices/${res.data.id}`);
    },
    onError: (e) => {
      if (e.fields?.length) applyServerErrors(e, setError);
      toast.error(e.message);
    },
  });

  // Bars read from files whose weight and carat are all there: the reception is made at once (files attached),
  // and its bars come onto the invoice like any received bar.
  const complete = (d) => d.pieces.length > 0 && d.pieces.every((p) => p.weight && p.karat);
  const makeReception = useMutation({
    meta: { silent: true },
    mutationFn: async ({ draft: d, files }) => {
      const rec = (
        await api('/bullion/invoices/receptions', {
          method: 'POST',
          body: { ...(allOffices && { location_id: Number(officeId) }), metal, party_id: Number(partyId), bars: d.pieces.map((p) => ({ weight_g: String(p.weight), karat: String(p.karat) })) },
        })
      ).data;
      for (const f of files) {
        const body = new FormData();
        body.append('table_name', 'bullion_reception');
        body.append('record_id', String(rec.id));
        body.append('file', f);
        await api('/attachments', { method: 'POST', body }).catch(() => toast.error(t('reception.fileFailed', { name: f.name })));
      }
      const open = (await api(`/bullion/invoices/open-bars?party_id=${partyId}&metal=${metal}&location_id=${officeId}`)).data;
      return { rec, group: open.find((g) => g.id === rec.id) };
    },
    onSuccess: ({ rec, group }, { draft: d }) => {
      toast.success(t('invoices.receptionMade', { no: rec.reception_no, count: group?.bars.length ?? 0 }));
      if (group) setRows((rs) => [...rs, ...group.bars.map((b) => barRow(b, group))]);
      setAi({ warnings: d.warnings });
      qc.invalidateQueries({ queryKey: ['receptions'] });
      setReading(false);
    },
    onError: (e) => toast.error(e.message),
  });

  if (!isNew && (!loaded || existing.isPending)) return <Skeleton className="h-60" />;
  const req = { required: t('signIn.required') };
  const dec4 = { pattern: { value: DEC4, message: t('invoices.bad4') } };
  const dec2 = { pattern: { value: DEC2, message: t('invoices.bad2') } };
  // The agent is the supplier/customer's own agent (set in Suppliers & customers), not chosen here.
  const agentOfParty = inv && partyId === String(inv.party.id) ? inv.agent : (parties.data ?? []).find((p) => String(p.id) === partyId)?.agent;
  const partyAgentHint = partyId ? (agentOfParty ? t('invoices.agentIs', { name: agentOfParty.name }) : t('invoices.agentNone')) : undefined;
  const partyOptions = (parties.data ?? []).filter((p) => p.approval_status !== 'rejected' && p.party_type !== (sale ? 'supplier' : 'customer')).map((p) => partyOptionsOf([p])[0]);
  if (inv && !partyOptions.some((o) => o.value === String(inv.party.id))) partyOptions.push({ value: String(inv.party.id), label: inv.party.name });
  const pickerReady = (sale || !!partyId) && !!officeId;

  // Bars that are not complete fill new bar rows (empty ones are replaced); the user completes and checks
  // them, nothing is saved yet.
  const applyDraft = (d, sentFiles) => {
    if (complete(d)) return makeReception.mutate({ draft: d, files: sentFiles });
    const kept = rows.filter((r) => !(r.newBar && !r.w && !r.k));
    setRows([...kept, ...d.pieces.map((p) => newBarRow({ w: p.weight ?? '', k: p.karat ?? '', check: p.uncertain }))]);
    setReadFiles((f) => [...f, ...sentFiles]);
    setAi({ warnings: d.warnings });
    setReading(false);
  };

  const submit = handleSubmit((v) => {
    if (!rows.length && !fees.length) return toast.error(t('invoices.needLine'));
    if (badNewBars(rows)) return toast.error(t('invoices.fixNewBars'));
    if (rows.some((r) => [r.rate, r.premium].some((x) => x && !DEC4.test(x)) || (r.charges && !DEC2.test(r.charges)))) return toast.error(t('invoices.fixMore'));
    if (fees.some((f) => !f.description.trim() || !DEC2.test(f.amount) || Number(f.amount) < 0)) return toast.error(t('invoices.fixFees'));
    save.mutate(v);
  });

  return (
    <form noValidate onSubmit={submit} className="mx-auto max-w-5xl space-y-6">
      <div className="space-y-2">
        <Link to={back} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {isNew ? t('nav.invoices') : inv?.invoice_no}
        </Link>
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">{isNew ? (sale ? t('invoices.newSale') : t('invoices.newPurchase')) : t('invoices.edit', { no: inv?.invoice_no })}</h1>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem] lg:items-start">
        <div className="space-y-6">
          <section className="grid gap-5 rounded-lg border bg-card shadow-sm p-5 sm:grid-cols-2">
            <Field id="metal" label={t('reception.metal')} hint={isNew ? undefined : t('reception.fixed')}>
              <Controller name="metal" control={control} render={({ field }) => (
                <Segmented label={t('reception.metal')} value={field.value} onChange={isNew ? (v) => (field.onChange(v), setRows([])) : () => {}} options={['gold', 'silver'].map((m) => ({ value: m, label: t(`metal.${m}`) }))} />
              )} />
            </Field>
            <Field id="pricing_type" label={t('invoices.pricingMode')} hint={isNew ? undefined : t('reception.fixed')}>
              <Controller name="pricing_type" control={control} render={({ field }) => (
                <Segmented label={t('invoices.pricingMode')} value={field.value} onChange={isNew ? field.onChange : () => {}} options={['fixed', 'unfixed'].map((p) => ({ value: p, label: t(`invoices.pricingType.${p}`) }))} />
              )} />
            </Field>
            <Field id="party_id" label={sale ? t('invoices.customer') : t('invoices.supplier')} error={errors.party_id?.message} hint={!isNew && Number(inv?.fixed_weight_g ?? 0) > 0 ? t('invoices.partyLocked') : partyAgentHint}>
              <Controller name="party_id" control={control} rules={req} render={({ field }) => (
                <SearchSelect id="party_id" value={field.value} onChange={(v) => (field.onChange(v), v !== field.value && setRows([]))} options={partyOptions} placeholder={sale ? t('invoices.pickCustomer') : t('reception.pickSupplier')} invalid={!!errors.party_id} />
              )} />
            </Field>
            {allOffices && (
              <Field id="location_id" label={t('reception.office')} error={errors.location_id?.message} hint={isNew ? undefined : t('reception.fixed')}>
                {isNew ? (
                  <Controller name="location_id" control={control} rules={req} render={({ field }) => (
                    <Pick id="location_id" value={field.value} onChange={(v) => (currencyPicked.current = false, field.onChange(v), setRows([]))} options={(offices.data ?? []).map((o) => ({ value: String(o.id), label: `${o.name} (${o.code})` }))} placeholder={t('departments.pickOffice')} invalid={!!errors.location_id} />
                  )} />
                ) : (
                  <Input id="location_id" value={inv?.location.name ?? ''} disabled readOnly />
                )}
              </Field>
            )}
            <Field id="currency_code" label={t('invoices.currency')} hint={t('invoices.currencyHint')}>
              <Controller name="currency_code" control={control} render={({ field }) => (
                <Pick id="currency_code" value={field.value} onChange={(v) => ((currencyPicked.current = true), field.onChange(v))} placeholder={t('invoices.officeCurrency')} options={(currencies.data ?? []).filter((c) => c.is_active || c.code === field.value).map((c) => ({ value: c.code, label: c.code }))} />
              )} />
            </Field>
            <Field id="invoice_date" label={t('invoices.date')} hint={isNew ? t('invoices.dateHint') : undefined}>
              <Controller name="invoice_date" control={control} render={({ field }) => <DateInput id="invoice_date" value={field.value} onChange={field.onChange} />} />
            </Field>
            {fixed ? (
              <>
                <Field id="base" label={t('invoices.base')} error={errors.base?.message} hint={t('invoices.baseHint')}>
                  <Controller name="base" control={control} rules={dec4} render={({ field }) => <RateInput id="base" value={field.value} onChange={field.onChange} weights={weights} placeholder={t('invoices.dayRate')} invalid={!!errors.base} />} />
                </Field>
                {!sale && <Controller name="lab_engagement" control={control} render={({ field }) => (
                  <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
                    <div>
                      <label htmlFor="lab_engagement" className="font-medium">{t('invoices.engagement')}</label>
                      <p className="text-xs text-muted-foreground">{field.value ? t('invoices.engagementYes') : t('invoices.engagementNo')}</p>
                    </div>
                    <Switch id="lab_engagement" checked={field.value} onCheckedChange={field.onChange} />
                  </div>
                )} />}
              </>
            ) : (
              <>
                <Field id="margin_pct" label={t('invoices.margin')} error={errors.margin_pct?.message}>
                  <Input id="margin_pct" inputMode="decimal" {...register('margin_pct', { ...(isNew && req), ...dec4 })} />
                </Field>
                <Field id="provisional_rate_per_g" label={t('invoices.provisionalRate')} error={errors.provisional_rate_per_g?.message} hint={t('invoices.provisionalHint')}>
                  <Controller name="provisional_rate_per_g" control={control} rules={dec4} render={({ field }) => <RateInput id="provisional_rate_per_g" value={field.value} onChange={field.onChange} weights={weights} placeholder={t('invoices.dayRate')} invalid={!!errors.provisional_rate_per_g} />} />
                </Field>
              </>
            )}
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">{sale ? t('invoices.stockTitle') : t('bars.title')}</h2>
              <div className="flex flex-wrap gap-2">
                {!sale && isNew && (
                  <>
                    <Button type="button" variant="outline" disabled={!pickerReady} onClick={() => setReading(true)}>
                      <Sparkles /> {t('invoices.readFiles')}
                    </Button>
                    <Button type="button" variant="outline" disabled={!pickerReady} onClick={() => setRows([...rows, newBarRow()])}>
                      <Plus /> {t('invoices.newBars')}
                    </Button>
                  </>
                )}
                <Button type="button" variant="outline" disabled={!pickerReady} onClick={() => setPicking(true)}>
                  <Plus /> {sale ? t('invoices.addStock') : t('invoices.addBars')}
                </Button>
              </div>
            </div>
            {!pickerReady && <p className="text-sm text-muted-foreground">{sale ? t('invoices.pickOfficeFirst') : t('invoices.pickSupplierFirst')}</p>}
            {ai && (
              <section role="status" className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <p className="flex items-center gap-2 font-medium">
                    <Sparkles className="size-4" /> {t('aiRead.filled')}
                  </p>
                  <button type="button" aria-label={t('setup.close')} onClick={() => setAi(null)}>
                    <X className="size-4" />
                  </button>
                </div>
                {ai.warnings.length > 0 && (
                  <ul className="space-y-1">
                    {ai.warnings.map((w, i) => (
                      <li key={i} className="flex gap-2">
                        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                        {w.message}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full text-sm">
                <thead className="bg-muted text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">{t('bars.refCol')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('bars.weight')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('bars.karatCol')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('bars.pure')}</th>
                    {fixed && <th className="px-3 py-2 text-right font-medium">{t('invoices.amount')}</th>}
                    <th className="w-20" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((r, i) => (
                    <BarLine key={r.key} row={r} i={i} n={rows.slice(0, i + 1).filter((x) => x.newBar).length} onEnter={i === rows.length - 1 && r.newBar ? () => setRows([...rows, newBarRow()]) : undefined} fixed={fixed} base={base} currency={shownCurrency} onChange={(n) => setRows(rows.map((x) => (x.key === r.key ? n : x)))} onRemove={() => setRows(rows.filter((x) => x.key !== r.key))} />
                  ))}
                  {!rows.length && (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">{sale ? t('invoices.noStock') : t('invoices.noBars')}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold">{t('invoices.fees')}</h2>
              <Button type="button" variant="outline" onClick={() => setFees([...fees, { key: `n${Date.now()}`, description: '', amount: '' }])}>
                <Plus /> {t('invoices.addFee')}
              </Button>
            </div>
            {fees.map((f, i) => (
              <div key={f.key} className="flex gap-2">
                <Input aria-label={t('invoices.feeDescription', { n: i + 1 })} placeholder={t('invoices.feeDescriptionPh')} value={f.description} onChange={(e) => setFees(fees.map((x) => (x.key === f.key ? { ...x, description: e.target.value } : x)))} />
                <Input aria-label={t('invoices.feeAmount', { n: i + 1 })} className="w-40 text-right" inputMode="decimal" placeholder="0" value={f.amount} onChange={(e) => setFees(fees.map((x) => (x.key === f.key ? { ...x, amount: e.target.value.replace(',', '.') } : x)))} />
                <Button type="button" variant="ghost" size="icon" aria-label={t('invoices.removeFee', { n: i + 1 })} onClick={() => setFees(fees.filter((x) => x.key !== f.key))}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            {!fees.length && <p className="text-sm text-muted-foreground">{sale ? t('invoices.feesHintSale') : t('invoices.feesHint')}</p>}
          </section>

          <section className="grid gap-5 rounded-lg border bg-card shadow-sm p-5 sm:grid-cols-2">
            {fixed && (
              <Field id="discount_amount" label={t('invoices.discount')} error={errors.discount_amount?.message}>
                <Input id="discount_amount" inputMode="decimal" placeholder="0" {...register('discount_amount', dec2)} />
              </Field>
            )}
            <Field id="other_charges" label={t('invoices.otherCharges')} error={errors.other_charges?.message} hint={t('invoices.otherHint')}>
              <Input id="other_charges" inputMode="decimal" placeholder="0" {...register('other_charges', dec2)} />
            </Field>
            <div className="sm:col-span-2">
              <Field id="remarks" label={t('reception.remarks')}>
                <Textarea id="remarks" rows={2} {...register('remarks')} />
              </Field>
            </div>
          </section>
        </div>

        <aside className="space-y-3 rounded-lg border bg-card shadow-sm p-5 lg:sticky lg:top-4">
          <h2 className="text-base font-semibold">{t('invoices.summary')}</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-2"><dt className="text-muted-foreground">{sale ? t('invoices.stockCount', { count: rows.length }) : t('bars.total', { count: rows.length })}</dt><dd className="tabular-nums">{grams(rows.reduce((a, r) => a + Number((r.stock ? r.stock.net_weight_g : r.bar.declared_gross_weight_g) ?? 0), 0))} g</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-muted-foreground">{t('invoices.totalFine')}</dt><dd className="tabular-nums">{grams(sum.fine)} g</dd></div>
            {fixed && <div className="flex justify-between gap-2"><dt className="text-muted-foreground">{t('invoices.metalValue')}</dt><dd className="tabular-nums">{sum.metal == null ? '—' : money(sum.metal, shownCurrency)}</dd></div>}
            {sum.fees > 0 && <div className="flex justify-between gap-2"><dt className="text-muted-foreground">{t('invoices.fees')}</dt><dd className="tabular-nums">{sale ? '+' : '−'}{money(sum.fees, shownCurrency)}</dd></div>}
            <div className="flex justify-between gap-2 border-t pt-2 text-base font-semibold">
              <dt>{t('invoices.total')}</dt>
              <dd className="tabular-nums">{fixed ? (sum.total == null ? t('invoices.atDayRate') : money(sum.total, shownCurrency)) : t('invoices.afterFixing')}</dd>
            </div>
          </dl>
          <div className="flex flex-col gap-2 pt-2">
            <Button type="submit" disabled={save.isPending}>{isNew ? t('invoices.save') : t('setup.save')}</Button>
            <Button type="button" variant="outline" onClick={() => navigate(back)}>{t('setup.cancel')}</Button>
          </div>
        </aside>
      </div>

      {reading && <ImageReadDialog onApply={applyDraft} onClose={() => setReading(false)} applying={makeReception.isPending} applyLabel={(d) => (complete(d) ? t('invoices.createReception') : t('aiRead.fill'))} />}
      <StockPicker
        open={sale && picking}
        onClose={() => setPicking(false)}
        query={{ metal, location_id: officeId, ...(id && { invoice_id: id }) }}
        taken={rows.map((r) => r.stock?.id)}
        onAdd={(picked) => setRows([...rows, ...picked.map((x) => stockRow(x))])}
      />
      <BarPicker
        open={!sale && picking}
        onClose={() => setPicking(false)}
        query={{ party_id: partyId, metal, location_id: officeId, ...(id && { invoice_id: id }) }}
        taken={rows.map((r) => r.bar?.id)}
        onAdd={(picked) => setRows([...rows, ...picked.map((x) => barRow(x.bar, x.reception))])}
      />
    </form>
  );
}

/** Keyed by type so switching between "new sale" and "new purchase" starts a fresh form. */
export default function InvoiceFormPage() {
  const [params] = useSearchParams();
  return <InvoiceForm key={params.get('type') ?? 'purchase'} />;
}
