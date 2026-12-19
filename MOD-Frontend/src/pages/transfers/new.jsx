import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { grams } from '@/lib/format';
import { Field, SearchBox } from '../setup/common';

// New transfer (Stitch "MOD Gold — New transfer"): from office, to office, remarks; tick
// in-stock pieces of the sending office (or arrive with pieces ticked in Inventory). One
// transfer per piece is created; the batch gets one delivery note.

function Pick({ id, value, onChange, options, placeholder }) {
  return (
    <Select value={value || undefined} onValueChange={(v) => v && onChange(v)}>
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

const label = (t, p) => `${t(`stock.metals.${p.metal}`)} · ${t(`stock.types.${p.item_type}`)}`;

export default function NewTransfer() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const preset = useLocation().state?.pieces ?? [];
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const [from, setFrom] = useState(() => String(preset[0]?.location.id ?? (allOffices ? '' : (user?.location?.id ?? ''))));
  const [to, setTo] = useState('');
  const [carrier, setCarrier] = useState('');
  const [remarks, setRemarks] = useState('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(() => new Map(preset.map((p) => [p.id, p])));
  const [errors, setErrors] = useState({});
  // The shipping parties of Setup > Delivery parties (a carrier, or one that is both carrier and recipient).
  const carriers = useQuery({ queryKey: ['delivery-parties', 'carrier'], queryFn: async () => (await api('/delivery-parties?kind=carrier&status=active&page_size=200')).data });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data });
  const q = new URLSearchParams({ page: '1', page_size: '200', status: 'in_stock', ...(from && { location_id: from }), ...(search.trim() && { search: search.trim() }) });
  const available = useQuery({ queryKey: ['stock', 'list', 'transfer', from, search], queryFn: async () => (await api(`/bullion/stock?${q}`)).data, enabled: !!from });
  const send = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api('/bullion/stock/transfers', { method: 'POST', body }),
    onSuccess: (res) => {
      toast.success(t('transfer.sent'));
      qc.invalidateQueries({ queryKey: ['stock'] });
      navigate('/bullion/transfers', { state: { sent: res.data.map((m) => m.id) } });
    },
    onError: (e) => toast.error(e.message),
  });
  const toggle = (p) =>
    setPicked((m) => {
      const n = new Map(m);
      if (n.has(p.id)) n.delete(p.id);
      else n.set(p.id, p);
      return n;
    });
  const changeFrom = (v) => {
    setFrom(v);
    setPicked(new Map());
    if (v === to) setTo('');
  };
  const list = [...picked.values()];
  const fine = list.reduce((s, p) => s + Number(p.fine_weight_g ?? 0), 0);
  const officeOptions = (offices.data ?? []).map((o) => ({ value: String(o.id), label: `${o.name} (${o.code})` }));
  const submit = (e) => {
    e.preventDefault();
    const fe = {};
    if (!from) fe.from = t('signIn.required');
    if (!to) fe.to = t('signIn.required');
    if (!carrier) fe.carrier = t('signIn.required');
    if (!list.length) fe.pieces = t('transfer.needPieces');
    setErrors(fe);
    if (Object.keys(fe).length) return;
    send.mutate({ inventory_ids: list.map((p) => p.id), to_location_id: Number(to), carrier_id: Number(carrier), remarks: remarks.trim() || null });
  };
  return (
    <form noValidate onSubmit={submit} className="space-y-6">
      <div className="space-y-2">
        <Link to="/bullion/transfers" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {t('transfer.back')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t('transfer.new')}</h1>
        <p className="text-sm text-muted-foreground">{t('transfer.newSubtitle')}</p>
      </div>
      <div className="grid gap-4 rounded-lg border bg-card p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-4">
        <Field id="tr_from" label={t('transfer.from')} error={errors.from}>
          {allOffices ? (
            <Pick id="tr_from" value={from} onChange={changeFrom} options={officeOptions} placeholder={t('transfer.pickOffice')} />
          ) : (
            <p id="tr_from" className="py-2 text-sm font-medium">
              {user?.location?.name} ({user?.location?.code})
            </p>
          )}
        </Field>
        <Field id="tr_to" label={t('transfer.to')} error={errors.to}>
          <Pick id="tr_to" value={to} onChange={setTo} options={officeOptions.filter((o) => o.value !== from)} placeholder={t('transfer.pickOffice')} />
        </Field>
        <Field id="tr_carrier" label={t('transfer.shippingParty')} error={errors.carrier} hint={<Link to="/bullion/delivery-parties" className="hover:underline">{t('transfer.manageShipping')}</Link>}>
          <Pick id="tr_carrier" value={carrier} onChange={(v) => (setCarrier(v), setErrors((e) => ({ ...e, carrier: undefined })))} options={(carriers.data ?? []).map((c) => ({ value: String(c.id), label: c.phone ? `${c.name} · ${c.phone}` : c.name }))} placeholder={t('transfer.pickShipping')} />
        </Field>
        <Field id="tr_remarks" label={t('transfer.remarks')}>
          <Textarea id="tr_remarks" rows={1} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </Field>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-label={t('transfer.available')} className="space-y-3 rounded-lg border bg-card p-5 shadow-sm">
          <h2 className="text-base font-semibold">{t('transfer.available')}</h2>
          <SearchBox value={search} onChange={setSearch} placeholder={t('transfer.search')} />
          {(available.data ?? []).length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('transfer.noAvailable')}</p>
          ) : (
            <ul className="divide-y">
              {available.data.map((p) => (
                <li key={p.id} className="flex items-center gap-3 py-2 text-sm">
                  <Checkbox aria-label={t('transfer.add', { code: p.stock_code })} checked={picked.has(p.id)} onCheckedChange={() => toggle(p)} />
                  <span className="font-medium">{p.stock_code}</span>
                  <span className="text-muted-foreground">{label(t, p)}</span>
                  <span className="ml-auto tabular-nums">{grams(p.fine_weight_g)} g</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-label={t('transfer.inTransfer')} className="space-y-3 rounded-lg border bg-card p-5 shadow-sm">
          <h2 className="text-base font-semibold">{t('transfer.inTransfer')}</h2>
          {list.length === 0 ? (
            <p className={errors.pieces ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>{errors.pieces ?? t('transfer.nothingPicked')}</p>
          ) : (
            <ul className="divide-y">
              {list.map((p) => (
                <li key={p.id} className="flex items-center gap-3 py-2 text-sm">
                  <span className="font-medium">{p.stock_code}</span>
                  <span className="text-muted-foreground">{label(t, p)}</span>
                  <span className="ml-auto tabular-nums">{grams(p.fine_weight_g)} g</span>
                  <Button type="button" variant="ghost" size="icon-xs" aria-label={t('transfer.remove', { code: p.stock_code })} onClick={() => toggle(p)}>
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <p className="border-t pt-3 text-sm font-medium">{t('transfer.total', { count: list.length, fine: grams(fine) })}</p>
        </section>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => navigate('/bullion/transfers')}>
          {t('setup.cancel')}
        </Button>
        <Button type="submit" disabled={send.isPending}>
          <Send /> {t('transfer.send')}
        </Button>
      </div>
    </form>
  );
}
