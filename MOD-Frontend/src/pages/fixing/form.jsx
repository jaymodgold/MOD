import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchSelect, partyOptionsOf } from '@/components/search-select';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { grams, money, shortDate, rateText } from '@/lib/format';
import { usePhone } from '@/lib/use-media';
import { mulRound } from '@/lib/exact';
import { currencyPlaces } from '@/lib/format';
import { Field } from '../setup/common';
import { Tone } from '@/components/tone';
import { Segmented } from '../rates/chart';
import { GRAMS, RATE, allocated, autoFill, toAllocations } from './alloc';
import { DateInput } from '@/components/date-input';

// New price fixing (Stitch "MOD Gold — New price fixing"), a full page. Side (buy → purchases,
// sell → sales), metal, party, office, weight and the agreed rate (today's AM/PM office rate is
// shown, "Use" copies it). The party's open unfixed invoices are filled oldest first as the weight
// is typed; each line can be changed and what is left stays open on the fixing. Opened from an
// invoice ("Fix price"), that invoice comes first.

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

export default function FixingFormPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const fromInvoice = params.get('invoice');
  const back = fromInvoice ? `/bullion/invoices/${fromInvoice}` : '/bullion/fixing';
  const allOffices = user?.access?.bullion?.scope?.type === 'all';

  const [v, setV] = useState({
    fixing_type: params.get('side') === 'sell' ? 'sell' : 'buy',
    metal: params.get('metal') === 'silver' ? 'silver' : 'gold',
    party_id: params.get('party') ?? '',
    location_id: params.get('office') ?? '',
    weight_g: params.get('grams') ?? '',
    currency: '', // empty = the office's currency
    rate_per_g: '',
    rate_for: 'gram', // 'gram' or 'w<id>' (a weight type from Setup)
    rate_typed: '',
    metal_rate_id: null,
    fixed_at: '',
    remarks: '',
  });
  const [alloc, setAlloc] = useState(null); // null = follow the weight
  const [errors, setErrors] = useState({});
  const pickCurrency = (code) => {
    setV((o) => ({ ...o, currency: code, rate_per_g: '', rate_typed: '', metal_rate_id: null }));
    setAlloc(null);
  };
  const set = (k) => (x) => (setV((o) => ({ ...o, [k]: x?.target ? x.target.value : x })), setErrors((e) => ({ ...e, [k]: undefined })));
  const reset = (k) => (x) => (set(k)(x), setAlloc(null));

  const office = allOffices ? v.location_id : String(user?.location?.id ?? '');
  const parties = useQuery({ queryKey: ['parties', 'pick'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  const rateOf = (session) => ({
    queryKey: ['fixings', 'rate', v.metal, v.fixing_type, office, session, v.currency],
    queryFn: async () => (await api(`/bullion/fixings/suggested-rate?metal=${v.metal}&fixing_type=${v.fixing_type}&location_id=${office}&rate_session=${session}${v.currency ? `&currency_code=${v.currency}` : ''}`)).data,
    enabled: !!office,
    retry: false,
  });
  const weights = useQuery({ queryKey: ['weight-types', 'active'], queryFn: async () => (await api('/weight-types?status=active&page_size=200')).data, staleTime: 60_000 }).data ?? [];
  const rateG = v.rate_for.startsWith('w') ? Number(weights.find((w) => 'w' + w.id === v.rate_for)?.weight_g ?? 1) : 1;
  const am = useQuery(rateOf('am'));
  const pm = useQuery(rateOf('pm'));
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data, enabled: false }); // the app shell has already loaded it; this only reads it
  const officeCurrency = (allOffices ? (offices.data ?? []).find((o) => String(o.id) === v.location_id)?.currency_code : user?.location?.currency_code) ?? '';
  const currency = v.currency || officeCurrency || pm.data?.currency_code || am.data?.currency_code || '';
  const currencyChoices = (currencies.data ?? []).filter((c) => c.is_active || c.code === currency);
  const open = useQuery({
    queryKey: ['fixings', 'open-invoices', v.party_id, v.metal, v.fixing_type, office],
    queryFn: async () => (await api(`/bullion/fixings/open-invoices?party_id=${v.party_id}&metal=${v.metal}&fixing_type=${v.fixing_type}${office ? `&location_id=${office}` : ''}`)).data,
    enabled: !!v.party_id,
  });
  const all = (open.data ?? []).filter((i) => !currency || i.currency_code === currency);
  const invoices = fromInvoice ? [...all.filter((i) => String(i.id) === fromInvoice), ...all.filter((i) => String(i.id) !== fromInvoice)] : all;
  const values = alloc ?? autoFill(invoices, v.weight_g);
  const weight = Number(v.weight_g) || 0;
  const used = allocated(values);
  const amount = RATE.test(v.rate_per_g) ? mulRound(weight, v.rate_per_g, currencyPlaces(currency)) : null;

  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api('/bullion/fixings', { method: 'POST', body }),
    onSuccess: (res) => {
      const f = res.data;
      toast.success(f.status === 'pending' ? t('fixing.createdPending', { no: f.fixing_no }) : t('fixing.created', { no: f.fixing_no }));
      qc.invalidateQueries({ queryKey: ['fixings'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      navigate(`/bullion/fixing/${f.id}`);
    },
    onError: (e) => {
      const fe = {};
      for (const f of e.fields ?? []) fe[String(f.path).split('.')[0]] = f.message;
      setErrors(fe);
      toast.error(e.message);
    },
  });

  const submit = (e) => {
    e.preventDefault();
    const fe = {};
    const req = t('signIn.required');
    if (!v.party_id) fe.party_id = req;
    if (allOffices && !v.location_id) fe.location_id = req;
    if (!GRAMS.test(v.weight_g) || weight <= 0) fe.weight_g = t('payments.badGrams');
    if (!RATE.test(v.rate_per_g) || Number(v.rate_per_g) <= 0) fe.rate_per_g = t('fixing.badRate');
    if (Object.values(values).some((x) => x && !GRAMS.test(x))) fe.alloc = t('payments.badAlloc');
    else if (used > weight + 1e-9) fe.alloc = t('fixing.allocAbove');
    else {
      const over = invoices.find((i) => Number(values[i.id] ?? 0) > Number(i.open_g));
      if (over) fe.alloc = t('fixing.invoiceAbove', { no: over.invoice_no, g: grams(over.open_g) });
    }
    setErrors(fe);
    if (Object.keys(fe).length) return toast.error(t('payments.fix'));
    const allocations = toAllocations(values);
    save.mutate({
      fixing_type: v.fixing_type,
      metal: v.metal,
      ...(v.currency && { currency_code: v.currency }),
      party_id: Number(v.party_id),
      ...(allOffices && { location_id: Number(v.location_id) }),
      weight_g: v.weight_g,
      rate_per_g: v.rate_per_g,
      ...(rateG !== 1 && { weight_type_id: Number(v.rate_for.slice(1)), rate_typed: v.rate_typed }),
      metal_rate_id: v.metal_rate_id,
      fixed_at: v.fixed_at ? new Date(v.fixed_at).toISOString() : undefined,
      remarks: v.remarks || null,
      ...(allocations.length ? { allocations } : { auto_allocate: false }),
    });
  };

  const needType = v.fixing_type === 'buy' ? 'supplier' : 'customer';
  const partyOptions = (parties.data ?? [])
    .filter((p) => p.approval_status !== 'rejected' && (p.party_type === 'both' || p.party_type === needType))
    .map((p) => partyOptionsOf([p])[0]);
  // The rate per gram is what is saved. Typed for a weight type, it is the typed rate / its grams (4 decimals).
  const perGramOf = (typed, g) => (RATE.test(typed) && Number(typed) > 0 ? String(Number((Number(typed) / g).toFixed(4))) : '');
  const typeRate = (text) => (setV((o) => ({ ...o, rate_typed: text, rate_per_g: rateG === 1 ? text : perGramOf(text, rateG), metal_rate_id: null })), setErrors((e) => ({ ...e, rate_per_g: undefined })));
  const pickRateFor = (x) => {
    const g = x.startsWith('w') ? Number(weights.find((w) => 'w' + w.id === x)?.weight_g ?? 1) : 1;
    setV((o) => ({ ...o, rate_for: x, rate_typed: RATE.test(o.rate_per_g) ? String(Number((Number(o.rate_per_g) * g).toFixed(4))) : '' }));
  };
  const applyRate = (r) => (setV((o) => ({ ...o, rate_per_g: String(Number(r.rate_per_g)), rate_typed: String(Number((Number(r.rate_per_g) * rateG).toFixed(4))), metal_rate_id: r.metal_rate_id })), setErrors((e) => ({ ...e, rate_per_g: undefined })));
  const needsApproval = !(user?.roles ?? []).some((r) => r.code === 'ADMIN' || r.code === 'FINANCE_MANAGER');
  const suggestions = [
    ['AM', am.data],
    ['PM', pm.data],
  ].filter(([, r]) => r?.rate_per_g);

  const phone = usePhone();
  // Phones: Side and Metal share a row, Weight and Rate share a row (Stitch phone). Tablet and up: 12 columns.
  const three = weights.length > 0 ? 'sm:col-span-3' : 'sm:col-span-4';
  const partyName = (parties.data ?? []).find((p) => String(p.id) === v.party_id)?.name ?? '';
  const remaining = Math.max(0, weight - used);

  return (
    <form noValidate onSubmit={submit} className="mx-auto max-w-6xl space-y-6">
      <div className="space-y-2">
        <Link to={back} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {fromInvoice ? t('payments.backInvoice') : t('nav.fixing')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t('fixing.newTitle')}</h1>
      </div>

      <section className="rounded-lg border bg-card shadow-sm">
        <h2 className="px-6 py-4 text-base font-semibold">{t('fixing.details')}</h2>
        <div className="grid grid-cols-12 gap-4 border-t p-4 sm:p-6">
          <Field id="fixing_type" label={t('fixing.side')} className="col-span-6 sm:col-span-3">
            <Segmented full label={t('fixing.side')} value={v.fixing_type} onChange={(x) => (reset('fixing_type')(x), set('party_id')(''))} options={['buy', 'sell'].map((x) => ({ value: x, label: t(`fixing.sides.${x}`) }))} />
          </Field>
          <Field id="metal" label={t('reception.metal')} className="col-span-6 sm:col-span-3">
            <Segmented full label={t('reception.metal')} value={v.metal} onChange={reset('metal')} options={['gold', 'silver'].map((x) => ({ value: x, label: t(`metal.${x}`) }))} />
          </Field>
          <Field id="party_id" label={t('invoices.party')} error={errors.party_id} className="col-span-12 sm:col-span-6">
            <SearchSelect id="party_id" value={v.party_id} onChange={reset('party_id')} options={partyOptions} placeholder={v.fixing_type === 'buy' ? t('reception.pickSupplier') : t('fixing.pickCustomer')} invalid={!!errors.party_id} />
          </Field>
          {allOffices && (
            <Field id="location_id" label={t('reception.office')} error={errors.location_id} className="col-span-12 sm:col-span-4">
              <Pick id="location_id" value={v.location_id} onChange={(x) => (reset('location_id')(x), set('currency')(''))} options={(offices.data ?? []).map((o) => ({ value: String(o.id), label: `${o.name} (${o.code})` }))} placeholder={t('departments.pickOffice')} invalid={!!errors.location_id} />
            </Field>
          )}
          <Field id="fixed_at" label={t('fixing.dateTime')} hint={t('fixing.nowHint')} className={allOffices ? 'col-span-12 sm:col-span-4' : 'col-span-12 sm:col-span-6'}>
            <DateInput time id="fixed_at" value={v.fixed_at} onChange={set('fixed_at')} />
          </Field>
          <Field id="currency" label={t('invoices.currency')} className={allOffices ? 'col-span-12 sm:col-span-4' : 'col-span-12 sm:col-span-6'}>
            {currencyChoices.length > 1 ? (
              <Pick id="currency" value={currency} onChange={pickCurrency} options={currencyChoices.map((c) => ({ value: c.code, label: c.code }))} placeholder={t('invoices.currency')} />
            ) : (
              <Input id="currency" value={currency} readOnly disabled />
            )}
          </Field>
          <Field id="weight_g" label={t('fixing.weight')} error={errors.weight_g} className={`col-span-6 ${three}`}>
            <Input id="weight_g" inputMode="decimal" className="text-right tabular-nums" value={v.weight_g} onChange={(e) => reset('weight_g')(e.target.value.replace(',', '.'))} aria-invalid={!!errors.weight_g} />
          </Field>
          {weights.length > 0 && (
            <Field id="rate_for" label={t('fixing.rateFor')} className="order-1 col-span-12 sm:order-none sm:col-span-3">
              <Select value={v.rate_for} onValueChange={pickRateFor}>
                <SelectTrigger id="rate_for" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="gram">{t('metal.units.gram')}</SelectItem>
                  {weights.map((w) => (
                    <SelectItem key={w.id} value={'w' + w.id}>
                      {w.name} ({Number(w.weight_g)} g)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field id="rate_per_g" label={rateG === 1 ? (currency ? t('fixing.rateIn', { c: currency }) : t('fixing.rate')) : currency ? t('fixing.rateForIn', { c: currency }) : t('fixing.rateFor')} error={errors.rate_per_g} className={`col-span-6 ${three}`}>
            <Input id="rate_per_g" inputMode="decimal" className="text-right tabular-nums" value={rateG === 1 ? v.rate_per_g : v.rate_typed} onChange={(e) => typeRate(e.target.value.replace(',', '.'))} aria-invalid={!!errors.rate_per_g} />
            {rateG !== 1 && RATE.test(v.rate_per_g) && <p className="text-xs tabular-nums text-muted-foreground">{t('metal.perGram', { value: v.rate_per_g })}</p>}
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {suggestions.length ? (
                <>
                  {t('fixing.todayRate')}
                  {suggestions.map(([s, r]) => (
                    <Button key={s} type="button" variant="outline" size="xs" onClick={() => applyRate(r)} aria-label={t('fixing.useRate', { s })}>
                      {s}: {rateText(r.rate_per_g, r.currency_code)}
                    </Button>
                  ))}
                </>
              ) : (
                office && !am.isPending && !pm.isPending && t('fixing.noRate')
              )}
            </div>
          </Field>
          <Field id="amount" label={t('payments.amount')} className={`order-2 col-span-12 sm:order-none ${three}`}>
            <Input id="amount" readOnly className="h-14 bg-muted text-xl font-semibold tabular-nums sm:h-10 sm:text-right sm:text-base sm:font-medium lg:text-sm" value={amount == null ? '' : money(amount, currency)} />
          </Field>
          <Field id="remarks" label={t('reception.remarks')} className="order-3 col-span-12 sm:order-none">
            <Textarea id="remarks" rows={2} value={v.remarks} onChange={set('remarks')} />
          </Field>
        </div>
      </section>

      <section className="overflow-hidden sm:rounded-lg sm:border sm:bg-card sm:shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 py-2 sm:px-6 sm:py-4">
          <h2 className="text-base font-semibold">{t('fixing.allocateTitle')}</h2>
          {v.party_id && <span className="text-sm text-muted-foreground">{t('fixing.unfixedFor', { count: invoices.length, party: partyName })}</span>}
        </div>
        {phone ? (
          <div className="space-y-3">
            {invoices.map((i) => (
              <div key={i.id} className="space-y-3 rounded-lg border bg-card p-3.5 shadow-sm">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">{i.invoice_no}</span>
                  <span className="text-xs text-muted-foreground">{shortDate(i.invoice_date)}</span>
                </div>
                <div className="grid grid-cols-3 gap-2 border-y py-2">
                  {[
                    ['fixing.fineShort', i.total_fine_weight_g],
                    ['fixing.fixedShort', i.fixed_weight_g],
                    ['fixing.unfixedShort', i.open_g],
                  ].map(([k, g]) => (
                    <div key={k}>
                      <span className="block text-[11px] text-muted-foreground">{t(k)}</span>
                      <span className="text-xs font-medium tabular-nums">{grams(g)} g</span>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex flex-1 items-center gap-2">
                    <span className="whitespace-nowrap text-xs text-muted-foreground">{t('payments.allocateG')}</span>
                    <Input aria-label={t('fixing.allocateTo', { no: i.invoice_no })} className="h-9 text-right tabular-nums" inputMode="decimal" value={values[i.id] ?? ''} onChange={(e) => setAlloc({ ...values, [i.id]: e.target.value.replace(',', '.') })} />
                  </div>
                  <div className="text-right">
                    <span className="block text-[11px] text-muted-foreground">{t('payments.amount')}</span>
                    <span className="text-sm font-semibold tabular-nums">{RATE.test(v.rate_per_g) ? money(mulRound(values[i.id] || 0, v.rate_per_g, currencyPlaces(currency)), currency) : '—'}</span>
                  </div>
                </div>
              </div>
            ))}
            {!invoices.length && <p className="rounded-lg border bg-card px-4 py-6 text-center text-sm text-muted-foreground">{!v.party_id ? t('fixing.pickPartyFirst') : open.isPending ? '…' : t('fixing.noOpen')}</p>}
          </div>
        ) : (
        <div className="overflow-x-auto border-t">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">{t('invoices.number')}</th>
                <th className="px-4 py-2.5 font-medium">{t('invoices.date')}</th>
                <th className="px-4 py-2.5 text-right font-medium">{t('fixing.fineG')}</th>
                <th className="px-4 py-2.5 text-right font-medium">{t('fixing.alreadyG')}</th>
                <th className="px-4 py-2.5 text-right font-medium">{t('fixing.unfixedG')}</th>
                <th className="w-40 px-4 py-2.5 text-right font-medium">{t('payments.allocateG')}</th>
                <th className="px-4 py-2.5 text-right font-medium">{t('payments.amount')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td className="px-4 py-3 lg:py-2.5 font-medium">{i.invoice_no}</td>
                  <td className="px-4 py-3 lg:py-2.5">{shortDate(i.invoice_date)}</td>
                  <td className="px-4 py-3 lg:py-2.5 text-right tabular-nums">{grams(i.total_fine_weight_g)}</td>
                  <td className="px-4 py-3 lg:py-2.5 text-right tabular-nums">{grams(i.fixed_weight_g)}</td>
                  <td className="px-4 py-3 lg:py-2.5 text-right tabular-nums">{grams(i.open_g)}</td>
                  <td className="px-4 py-2">
                    <Input aria-label={t('fixing.allocateTo', { no: i.invoice_no })} className="ml-auto h-9 w-28 text-right tabular-nums lg:h-8" inputMode="decimal" value={values[i.id] ?? ''} onChange={(e) => setAlloc({ ...values, [i.id]: e.target.value.replace(',', '.') })} />
                  </td>
                  <td className="px-4 py-3 lg:py-2.5 text-right whitespace-nowrap tabular-nums">{RATE.test(v.rate_per_g) ? money(mulRound(values[i.id] || 0, v.rate_per_g, currencyPlaces(currency)), currency) : '—'}</td>
                </tr>
              ))}
              {!invoices.length && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                    {!v.party_id ? t('fixing.pickPartyFirst') : open.isPending ? '…' : t('fixing.noOpen')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )}
        {errors.alloc && (
          <div className="border-t px-6 py-3">
            <p role="alert" className="text-sm text-destructive">{errors.alloc}</p>
          </div>
        )}
      </section>

      {phone && needsApproval && <Tone tone="amber">{t('fixing.needsApproval')}</Tone>}
      <div className="sticky bottom-0 z-20 -mx-4 -mb-4 flex flex-wrap items-center justify-between gap-3 border-t bg-card px-4 py-3 sm:-mx-6 sm:-mb-6 sm:px-6">
        {phone ? (
          <>
            <div className="flex w-full items-center justify-between">
              <span className="text-sm font-semibold tabular-nums">{t('fixing.remainingLine', { r: grams(remaining) })}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{t('fixing.allocatedOf', { a: grams(used), w: grams(weight) })}</span>
            </div>
            <Button type="submit" disabled={save.isPending} className="h-11 w-full">
              {t('fixing.save')}
            </Button>
          </>
        ) : (
          <>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm tabular-nums">{t('fixing.summaryLine', { w: grams(weight), a: grams(used), r: grams(remaining) })}</span>
          {needsApproval && <Tone tone="amber">{t('fixing.needsApproval')}</Tone>}
        </div>
        <div className="flex items-center gap-2.5">
          <Button type="button" variant="outline" onClick={() => navigate(back)}>
            {t('setup.cancel')}
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {t('fixing.save')}
          </Button>
        </div>
          </>
        )}
      </div>
    </form>
  );
}
