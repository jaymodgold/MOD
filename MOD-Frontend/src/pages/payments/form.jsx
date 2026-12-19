import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle, ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchSelect, partyOptionsOf } from '@/components/search-select';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { grams, longDate, money, pctFromPpt } from '@/lib/format';
import { Field } from '../setup/common';
import { Segmented } from '../rates/chart';
import { StockPicker } from '../invoices/stock-picker';
import { ACCOUNT_FOR, GRAMS, METHODS, MONEY, allocated, autoFill, toAllocations } from './alloc';
import { DateInput } from '@/components/date-input';

// New payment (Stitch "MOD Gold — New payment"), a full page. Money: account, amount, and the
// party's open invoices filled oldest first as the amount is typed (each line can be changed; the
// rest is an advance). Overpaid invoices of the other kind take refunds. Metal: stock paid out or
// metal received, in fine grams. Agents' payments are not allocated. Opened from an invoice
// ("Add payment"), the party, direction and that invoice come filled in.

const NONE = '__none';

function Pick({ id, value, onChange, options, placeholder, invalid }) {
  return (
    <Select value={value || undefined} onValueChange={(v) => v && onChange(v === NONE ? '' : v)}>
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

export default function PaymentFormPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const fromInvoice = params.get('invoice');
  const back = fromInvoice ? `/bullion/invoices/${fromInvoice}` : '/bullion/payments';
  const allOffices = user?.access?.bullion?.scope?.type === 'all';

  const [v, setV] = useState({
    direction: params.get('direction') === 'in' ? 'in' : 'out',
    who: 'party',
    party_id: params.get('party') ?? '',
    agent_id: '',
    location_id: params.get('office') ?? '',
    method: 'cash',
    account_id: '',
    amount: params.get('amount') ?? '',
    paid_at: '',
    reference_no: '',
    bank_name: '',
    remarks: '',
    metal: 'gold',
    metal_weight_g: '',
    purity_ppt: '', // typed in per mille
    item_type: 'bar',
    serial_no: '',
  });
  const [alloc, setAlloc] = useState(null); // null = follow the amount (auto); else typed
  const [stock, setStock] = useState([]);
  const [picking, setPicking] = useState(false);
  const [errors, setErrors] = useState({});
  const set = (k) => (x) => (setV((o) => ({ ...o, [k]: x?.target ? x.target.value : x })), setErrors((e) => ({ ...e, [k]: undefined })));

  const isMetal = v.method === 'metal';
  const office = allOffices ? v.location_id : String(user?.location?.id ?? '');
  const parties = useQuery({ queryKey: ['parties', 'pick'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data });
  const agents = useQuery({ queryKey: ['agents', 'active'], queryFn: async () => (await api('/agents?status=active&page_size=200')).data });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  const accounts = useQuery({
    queryKey: ['payments', 'accounts', office, v.method],
    queryFn: async () => (await api(`/bullion/accounts?status=active&page_size=200&account_type=${ACCOUNT_FOR[v.method]}${office ? `&location_id=${office}` : ''}`)).data,
    enabled: !isMetal,
  });
  const account = (accounts.data ?? []).find((a) => String(a.id) === v.account_id);
  const currency = account?.currency_code ?? '';
  const open = useQuery({
    queryKey: ['payments', 'open-invoices', v.party_id, v.direction, office],
    queryFn: async () => (await api(`/bullion/payments/open-invoices?party_id=${v.party_id}&direction=${v.direction}${office ? `&location_id=${office}` : ''}`)).data,
    enabled: v.who === 'party' && !!v.party_id,
  });
  const invoices = (open.data ?? []).filter((i) => !isMetal || (i.pricing_type === 'unfixed' && !i.refund));
  // Opened from an invoice: that invoice first, then the rest oldest first.
  const ordered = fromInvoice ? [...invoices.filter((i) => String(i.id) === fromInvoice), ...invoices.filter((i) => String(i.id) !== fromInvoice)] : invoices;
  const values = alloc ?? (isMetal ? {} : autoFill(ordered, v.amount, currency));
  const total = isMetal ? (stock.length ? stock.reduce((a, s) => a + Number(s.fine_weight_g ?? 0), 0) : Number(v.metal_weight_g) * (Number(v.purity_ppt) / 1000) || 0) : Number(v.amount) || 0;
  const used = allocated(values);

  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api('/bullion/payments', { method: 'POST', body }),
    onSuccess: (res) => {
      const p = res.data;
      toast.success(p.status === 'pending' ? t('payments.createdPending', { no: p.payment_no }) : t('payments.created', { no: p.payment_no }));
      qc.invalidateQueries({ queryKey: ['payments'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      navigate(`/bullion/payments/${p.id}`);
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
    if (v.who === 'party' && !v.party_id) fe.party_id = req;
    if (v.who === 'agent' && !v.agent_id) fe.agent_id = req;
    if (allOffices && !v.location_id) fe.location_id = req;
    if (!isMetal) {
      if (!v.account_id) fe.account_id = req;
      if (!MONEY.test(v.amount) || Number(v.amount) <= 0) fe.amount = t('payments.badAmount');
    } else if (v.direction === 'out') {
      if (!stock.length) fe.stock = t('payments.needStock');
    } else {
      if (!GRAMS.test(v.metal_weight_g) || Number(v.metal_weight_g) <= 0) fe.metal_weight_g = t('payments.badGrams');
      if (!/^\d{1,4}(\.\d{1,2})?$/.test(v.purity_ppt) || Number(v.purity_ppt) <= 0 || Number(v.purity_ppt) > 1000) fe.purity_ppt = t('payments.badPurity');
    }
    const bad = Object.entries(values).find(([, x]) => x && !(isMetal ? GRAMS : MONEY).test(x));
    if (bad) fe.alloc = t('payments.badAlloc');
    else if (used > total + 1e-9) fe.alloc = t('payments.allocAbove');
    setErrors(fe);
    if (Object.keys(fe).length) return toast.error(t('payments.fix'));
    const allocations = v.who === 'party' ? toAllocations(values, isMetal) : [];
    save.mutate({
      direction: v.direction,
      method: v.method,
      ...(v.who === 'party' ? { party_id: Number(v.party_id) } : { agent_id: Number(v.agent_id) }),
      ...(allOffices && { location_id: Number(v.location_id) }),
      ...(isMetal
        ? { metal: v.metal, ...(v.direction === 'out' ? { inventory_ids: stock.map((s) => s.id) } : { metal_weight_g: v.metal_weight_g, purity_pct: pctFromPpt(v.purity_ppt), item_type: v.item_type, serial_no: v.serial_no || null }) }
        : { account_id: Number(v.account_id), amount: v.amount }),
      paid_at: v.paid_at || undefined,
      reference_no: v.reference_no || null,
      bank_name: v.method === 'cheque' ? v.bank_name || null : null,
      remarks: v.remarks || null,
      // Metal with nothing typed: the server allocates oldest first. Money: what the table shows.
      ...(allocations.length ? { allocations } : { auto_allocate: isMetal && v.who === 'party' }),
    });
  };

  const partyOptions = (parties.data ?? []).filter((p) => p.approval_status !== 'rejected').map((p) => partyOptionsOf([p])[0]);
  const unit = (x) => (isMetal ? `${grams(x)} g` : money(x, currency));

  return (
    <form noValidate onSubmit={submit} className="mx-auto max-w-4xl space-y-6">
      <div className="space-y-2">
        <Link to={back} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {fromInvoice ? t('payments.backInvoice') : t('nav.payments')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t('payments.new')}</h1>
      </div>

      <section className="grid gap-5 rounded-lg border bg-card shadow-sm p-5 sm:grid-cols-2">
        <Field id="direction" label={t('payments.direction')}>
          <Segmented label={t('payments.direction')} value={v.direction} onChange={(x) => (set('direction')(x), setAlloc(null))} options={['out', 'in'].map((d) => ({ value: d, label: t(`payments.dir.${d}`) }))} />
        </Field>
        <Field id="who" label={t('payments.counterparty')}>
          <Segmented label={t('payments.counterparty')} value={v.who} onChange={(x) => (set('who')(x), setAlloc(null), x === 'agent' && isMetal && set('method')('cash'))} options={['party', 'agent'].map((w) => ({ value: w, label: t(`payments.whoType.${w}`) }))} />
        </Field>
        {v.who === 'party' ? (
          <Field id="party_id" label={t('invoices.party')} error={errors.party_id}>
            <SearchSelect id="party_id" value={v.party_id} onChange={(x) => (set('party_id')(x), setAlloc(null))} options={partyOptions} placeholder={t('reception.pickSupplier')} invalid={!!errors.party_id} />
          </Field>
        ) : (
          <Field id="agent_id" label={t('parties.agent')} error={errors.agent_id} hint={t('payments.agentHint')}>
            <SearchSelect id="agent_id" value={v.agent_id} onChange={set('agent_id')} options={(agents.data ?? []).map((a) => ({ value: String(a.id), label: `${a.name} (${a.agent_code})` }))} placeholder={t('payments.pickAgent')} invalid={!!errors.agent_id} />
          </Field>
        )}
        {allOffices && (
          <Field id="location_id" label={t('reception.office')} error={errors.location_id}>
            <Pick id="location_id" value={v.location_id} onChange={(x) => (set('location_id')(x), set('account_id')(''), setStock([]))} options={(offices.data ?? []).map((o) => ({ value: String(o.id), label: `${o.name} (${o.code})` }))} placeholder={t('departments.pickOffice')} invalid={!!errors.location_id} />
          </Field>
        )}
        <div className="sm:col-span-2">
          <Field id="method" label={t('payments.method')}>
            <Segmented
              label={t('payments.method')}
              value={v.method}
              onChange={(x) => (set('method')(x), set('account_id')(''), setAlloc(null))}
              options={METHODS.filter((m) => m !== 'metal' || v.who === 'party').map((m) => ({ value: m, label: t(`payments.methods.${m}`) }))}
            />
          </Field>
        </div>
        {!isMetal ? (
          <>
            <Field id="account_id" label={t('payments.account')} error={errors.account_id} hint={account ? t('payments.inCurrency', { c: account.currency_code }) : undefined}>
              <Pick id="account_id" value={v.account_id} onChange={(x) => (set('account_id')(x), setAlloc(null))} options={(accounts.data ?? []).map((a) => ({ value: String(a.id), label: `${a.name} · ${a.currency_code}` }))} placeholder={t('payments.pickAccount')} invalid={!!errors.account_id} />
            </Field>
            <Field id="amount" label={t('payments.amount')} error={errors.amount}>
              <Input id="amount" inputMode="decimal" value={v.amount} onChange={(e) => (set('amount')(e.target.value.replace(',', '.')), setAlloc(null))} aria-invalid={!!errors.amount} />
            </Field>
            {v.method === 'cheque' && (
              <Field id="bank_name" label={t('payments.chequeBank')}>
                <Input id="bank_name" value={v.bank_name} onChange={set('bank_name')} />
              </Field>
            )}
          </>
        ) : (
          <>
            <Field id="metal" label={t('reception.metal')}>
              <Segmented label={t('reception.metal')} value={v.metal} onChange={(x) => (set('metal')(x), setStock([]))} options={['gold', 'silver'].map((m) => ({ value: m, label: t(`metal.${m}`) }))} />
            </Field>
            {v.direction === 'in' && (
              <>
                <Field id="metal_weight_g" label={t('payments.weightIn')} error={errors.metal_weight_g}>
                  <Input id="metal_weight_g" inputMode="decimal" value={v.metal_weight_g} onChange={(e) => set('metal_weight_g')(e.target.value.replace(',', '.'))} />
                </Field>
                <Field id="purity_ppt" label={t('payments.purityIn')} error={errors.purity_ppt ?? errors.purity_pct} hint={total ? t('payments.fineIs', { g: grams(total) }) : undefined}>
                  <Input id="purity_ppt" inputMode="decimal" value={v.purity_ppt} onChange={(e) => set('purity_ppt')(e.target.value.replace(',', '.'))} />
                </Field>
                <Field id="item_type" label={t('reception.type')}>
                  <Segmented label={t('reception.type')} value={v.item_type} onChange={set('item_type')} options={['bar', 'scrap'].map((x) => ({ value: x, label: t(`reception.itemType.${x}`) }))} />
                </Field>
                <Field id="serial_no" label={t('payments.serial')}>
                  <Input id="serial_no" value={v.serial_no} onChange={set('serial_no')} />
                </Field>
              </>
            )}
          </>
        )}
        <Field id="paid_at" label={t('payments.date')} hint={t('invoices.dateHint')}>
          <DateInput id="paid_at" value={v.paid_at} onChange={set('paid_at')} />
        </Field>
        <Field id="reference_no" label={t('payments.reference')}>
          <Input id="reference_no" value={v.reference_no} onChange={set('reference_no')} />
        </Field>
        <div className="sm:col-span-2">
          <Field id="remarks" label={t('reception.remarks')}>
            <Textarea id="remarks" rows={2} value={v.remarks} onChange={set('remarks')} />
          </Field>
        </div>
      </section>

      {isMetal && v.direction === 'out' && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold">{t('payments.stockOut')}</h2>
            <Button type="button" variant="outline" disabled={!office} onClick={() => setPicking(true)}>
              <Plus /> {t('invoices.addStock')}
            </Button>
          </div>
          {errors.stock && <p className="text-sm text-destructive">{errors.stock}</p>}
          <ul className="divide-y rounded-lg border bg-card">
            {stock.map((s) => (
              <li key={s.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="flex-1 font-medium">{s.stock_code}</span>
                <span className="tabular-nums">{grams(s.fine_weight_g)} g</span>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={t('payments.removeStock', { code: s.stock_code })} onClick={() => setStock(stock.filter((x) => x.id !== s.id))}>
                  <Trash2 />
                </Button>
              </li>
            ))}
            {!stock.length && <li className="px-3 py-4 text-center text-sm text-muted-foreground">{t('invoices.noStock')}</li>}
          </ul>
          <StockPicker open={picking} onClose={() => setPicking(false)} query={{ metal: v.metal, location_id: office }} taken={stock.map((s) => s.id)} onAdd={(picked) => setStock([...stock, ...picked])} />
        </section>
      )}

      {v.who === 'party' && v.party_id && (
        <section className="space-y-3">
          <div>
            <h2 className="text-base font-semibold">{t('payments.allocate')}</h2>
            <p className="text-sm text-muted-foreground">{isMetal ? t('payments.allocateMetalHint') : t('payments.allocateHint')}</p>
          </div>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">{t('invoices.number')}</th>
                  <th className="px-3 py-2 font-medium">{t('invoices.date')}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('invoices.total')}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('invoices.paid')}</th>
                  <th className="px-3 py-2 text-right font-medium">{t('payments.open')}</th>
                  <th className="w-40 px-3 py-2 text-right font-medium">{isMetal ? t('payments.allocateG') : t('payments.allocateCol')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {ordered.map((i) => {
                  const typed = Number(values[i.id] ?? 0);
                  const above = !isMetal && !i.refund && i.over_limit_needs_finance && typed > Number(i.open_amount);
                  return (
                    <tr key={i.id} className="align-top">
                      <td className="px-3 py-2">
                        <span className="font-medium">{i.invoice_no}</span>
                        {i.refund && <span className="ml-2 rounded bg-info/15 px-1.5 py-0.5 text-xs text-info">{t('payments.refund')}</span>}
                        {i.currency_code !== currency && currency && <span className="ml-2 text-xs text-muted-foreground">{i.currency_code}</span>}
                      </td>
                      <td className="px-3 py-2">{longDate(i.invoice_date)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{i.total_amount == null ? t('invoices.afterFixing') : money(i.total_amount, i.currency_code)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(i.paid_amount ?? 0, i.currency_code)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(i.open_amount, i.currency_code)}</td>
                      <td className="px-2 py-1.5">
                        <Input
                          aria-label={t('payments.allocateTo', { no: i.invoice_no })}
                          className="h-8 text-right tabular-nums"
                          inputMode="decimal"
                          value={values[i.id] ?? ''}
                          onChange={(e) => setAlloc({ ...values, [i.id]: e.target.value.replace(',', '.') })}
                        />
                        {above && (
                          <p className="mt-1 flex items-center gap-1 text-xs text-warning">
                            <AlertTriangle className="size-3" /> {t('payments.aboveLimit')}
                          </p>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {!ordered.length && (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                      {open.isPending ? '…' : t('payments.noOpen')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {errors.alloc && <p className="text-sm text-destructive">{errors.alloc}</p>}
          <p className="text-sm tabular-nums">
            {t('payments.paidLine', { paid: unit(total), alloc: unit(used), advance: unit(Math.max(0, total - used)) })}
          </p>
        </section>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => navigate(back)}>
          {t('setup.cancel')}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {t('payments.save')}
        </Button>
      </div>
    </form>
  );
}
