import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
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
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { grams, pptText } from '@/lib/format';
import { Field } from '../setup/common';
import { Segmented } from '../rates/chart';
import { DateInput } from '@/components/date-input';

// New delivery (B16), a page: office, metal, date, "Delivered by" and "Delivered to" from the
// Setup list, then the pieces — ticked on the Inventory page or picked here from the office's
// company stock, grouped by reception as in the ledger.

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

const groupOf = (st) => (st.reception ? { id: `r${st.reception.id}`, label: `${st.reception.reception_no} · ${st.reception.party.name}` } : { id: 'other', label: null });

function StockPicker({ open, onClose, onAdd, query, taken }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [openIds, setOpenIds] = useState([]);
  const [ticked, setTicked] = useState([]);
  const q = useQuery({ queryKey: ['deliveries', 'available', query], queryFn: async () => (await api(`/bullion/deliveries/available?${new URLSearchParams(query)}`)).data, enabled: open });
  const free = (q.data ?? []).filter((s) => !taken.includes(s.id) && (!search || [s.stock_code, s.serial_no, s.reception?.reception_no].some((x) => x?.toLowerCase().includes(search.toLowerCase()))));
  const groups = [];
  for (const s of free) {
    const g = groupOf(s);
    const found = groups.find((x) => x.id === g.id) ?? (groups.push({ ...g, items: [] }), groups[groups.length - 1]);
    found.items.push(s);
  }
  const picked = free.filter((s) => ticked.includes(s.id));
  const gross = picked.reduce((a, s) => a + Number(s.gross_weight_g ?? 0), 0);
  const toggle = (ids, on) => setTicked(on ? [...new Set([...ticked, ...ids])] : ticked.filter((x) => !ids.includes(x)));
  const close = () => (setTicked([]), setSearch(''), onClose());
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="flex max-h-[90svh] flex-col gap-0 p-0 sm:max-w-2xl">
        <DialogHeader className="border-b p-5">
          <DialogTitle className="text-xl">{t('delivery.pickTitle')}</DialogTitle>
          <DialogDescription>{t('delivery.pickHint')}</DialogDescription>
        </DialogHeader>
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          <Input aria-label={t('delivery.pickSearch')} placeholder={t('delivery.pickSearch')} value={search} onChange={(e) => setSearch(e.target.value)} />
          {q.isPending ? (
            <Skeleton className="h-32" />
          ) : groups.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{t('delivery.noStock')}</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {groups.map((g) => {
                const ids = g.items.map((s) => s.id);
                const n = ids.filter((id) => ticked.includes(id)).length;
                const expanded = openIds.includes(g.id);
                const label = g.label ?? t('delivery.otherStock');
                return (
                  <li key={g.id}>
                    <div className="flex items-center gap-3 p-3">
                      <Checkbox aria-label={t('delivery.tickGroup', { name: label })} checked={n === ids.length ? true : n ? 'indeterminate' : false} onCheckedChange={(v) => toggle(ids, !!v)} />
                      <button type="button" className="flex flex-1 items-center gap-2 text-left" aria-expanded={expanded} onClick={() => setOpenIds(expanded ? openIds.filter((x) => x !== g.id) : [...openIds, g.id])}>
                        {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                        <span className="font-medium">{label}</span>
                        <span className="ml-auto text-sm text-muted-foreground">
                          {n} / {ids.length}
                        </span>
                      </button>
                    </div>
                    {expanded && (
                      <ul className="space-y-1 px-3 pb-3 pl-12">
                        {g.items.map((s) => (
                          <li key={s.id} className="flex items-center gap-3 text-sm">
                            <Checkbox id={`ds-${s.id}`} checked={ticked.includes(s.id)} onCheckedChange={(v) => toggle([s.id], !!v)} />
                            <label htmlFor={`ds-${s.id}`} className="flex flex-1 justify-between gap-2">
                              <span>
                                {s.stock_code}
                                {s.reception && <span className="text-muted-foreground"> · {t('bars.ref', { n: s.reception.line_no })}</span>}
                              </span>
                              <span className="tabular-nums text-muted-foreground">{grams(s.gross_weight_g)} g</span>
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
          <span className="mr-auto text-sm text-muted-foreground tabular-nums">{t('delivery.pickedTotal', { count: picked.length, g: grams(gross) })}</span>
          <Button variant="outline" onClick={close}>
            {t('setup.cancel')}
          </Button>
          <Button disabled={!picked.length} onClick={() => (onAdd(picked), close())}>
            {t('delivery.addPicked', { count: picked.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function NewDelivery() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { state } = useLocation();
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const from = state?.pieces ?? [];
  const [v, setV] = useState(() => ({
    location_id: from[0] ? String(from[0].location.id) : allOffices ? '' : String(user?.location?.id ?? ''),
    metal: from[0]?.metal ?? 'gold',
    delivered_at: '',
    delivered_by_id: '',
    delivered_to_id: '',
    remarks: '',
  }));
  const [pieces, setPieces] = useState(from);
  const [picking, setPicking] = useState(false);
  const [errors, setErrors] = useState({});
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  const carriers = useQuery({ queryKey: ['delivery-parties', 'carrier'], queryFn: async () => (await api('/delivery-parties?kind=carrier&status=active&page_size=200')).data });
  const recipients = useQuery({ queryKey: ['delivery-parties', 'recipient'], queryFn: async () => (await api('/delivery-parties?kind=recipient&status=active&page_size=200')).data });
  const set = (f, clear) => (x) => (setV({ ...v, [f]: x?.target ? x.target.value : x }), setErrors({ ...errors, [f]: null }), clear && setPieces([]));
  const gross = pieces.reduce((a, p) => a + Number(p.gross_weight_g ?? 0), 0);
  const fine = pieces.reduce((a, p) => a + Number(p.fine_weight_g ?? 0), 0);
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api('/bullion/deliveries', { method: 'POST', body }),
    onSuccess: (res) => {
      toast.success(t('delivery.created', { no: res.data.delivery_no }));
      qc.invalidateQueries({ queryKey: ['deliveries'] });
      qc.invalidateQueries({ queryKey: ['stock'] });
      navigate(`/bullion/deliveries/${res.data.id}`);
    },
    onError: (e) => setErrors({ form: e.fields?.[0]?.message ?? e.message }),
  });
  const submit = (e) => {
    e.preventDefault();
    const err = {};
    if (!v.location_id) err.location_id = t('departments.pickOffice');
    if (!v.delivered_by_id) err.delivered_by_id = t('delivery.pickBy');
    if (!v.delivered_to_id) err.delivered_to_id = t('delivery.pickTo');
    if (!pieces.length) err.form = t('delivery.needPieces');
    setErrors(err);
    if (Object.values(err).some(Boolean)) return;
    save.mutate({
      metal: v.metal,
      ...(allOffices && { location_id: Number(v.location_id) }),
      ...(v.delivered_at && { delivered_at: v.delivered_at }),
      delivered_by_id: Number(v.delivered_by_id),
      delivered_to_id: Number(v.delivered_to_id),
      remarks: v.remarks.trim() || null,
      inventory_ids: pieces.map((p) => p.id),
    });
  };
  const partyOpts = (q) => (q.data ?? []).map((p) => ({ value: String(p.id), label: p.phone ? `${p.name} · ${p.phone}` : p.name }));

  return (
    <form noValidate onSubmit={submit} className="space-y-6">
      <Link to="/bullion/inventory?tab=deliveries" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
        <ArrowLeft className="size-4" /> {t('delivery.title')}
      </Link>
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t('delivery.new')}</h1>

      <section className="grid gap-4 rounded-lg border bg-card shadow-sm p-5 sm:grid-cols-2 lg:grid-cols-3">
        {allOffices && (
          <Field id="location_id" label={t('reception.office')} error={errors.location_id}>
            <Pick id="location_id" value={v.location_id} onChange={set('location_id', true)} options={(offices.data ?? []).map((o) => ({ value: String(o.id), label: `${o.name} (${o.code})` }))} placeholder={t('departments.pickOffice')} invalid={!!errors.location_id} />
          </Field>
        )}
        <Field id="metal" label={t('reception.metal')}>
          <Segmented value={v.metal} onChange={set('metal', true)} options={['gold', 'silver'].map((m) => ({ value: m, label: t(`metal.${m}`) }))} label={t('reception.metal')} />
        </Field>
        <Field id="delivered_at" label={t('delivery.date')} hint={t('delivery.dateHint')}>
          <DateInput id="delivered_at" value={v.delivered_at} onChange={set('delivered_at')} />
        </Field>
        <Field id="delivered_by_id" label={t('delivery.by')} error={errors.delivered_by_id} hint={carriers.isSuccess && !carriers.data.length ? t('delivery.addParties') : undefined}>
          <Pick id="delivered_by_id" value={v.delivered_by_id} onChange={set('delivered_by_id')} options={partyOpts(carriers)} placeholder={t('delivery.pickBy')} invalid={!!errors.delivered_by_id} />
        </Field>
        <Field id="delivered_to_id" label={t('delivery.to')} error={errors.delivered_to_id} hint={recipients.isSuccess && !recipients.data.length ? t('delivery.addParties') : undefined}>
          <Pick id="delivered_to_id" value={v.delivered_to_id} onChange={set('delivered_to_id')} options={partyOpts(recipients)} placeholder={t('delivery.pickTo')} invalid={!!errors.delivered_to_id} />
        </Field>
        <Field id="remarks" label={t('reception.remarks')}>
          <Textarea id="remarks" rows={2} value={v.remarks} onChange={set('remarks')} />
        </Field>
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t('delivery.pieces')}</h2>
          <Button type="button" variant="outline" disabled={!v.location_id} onClick={() => setPicking(true)}>
            <Plus /> {t('delivery.addPieces')}
          </Button>
        </div>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t('stock.col.code')}</th>
                <th className="px-3 py-2 font-medium">{t('delivery.reception')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('stock.col.gross')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('stock.col.purity')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('stock.col.fine')}</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {pieces.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-8 text-center text-muted-foreground">
                    {t('delivery.noPieces')}
                  </td>
                </tr>
              )}
              {pieces.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2 font-medium">{p.stock_code}</td>
                  <td className="px-3 py-2">{p.reception ? `${p.reception.reception_no} · ${t('bars.ref', { n: p.reception.line_no })}` : '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{grams(p.gross_weight_g)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{pptText(p.purity_pct)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{grams(p.fine_weight_g)}</td>
                  <td className="px-1 py-1 text-right">
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={t('delivery.remove', { code: p.stock_code })} onClick={() => setPieces(pieces.filter((x) => x.id !== p.id))}>
                      <Trash2 />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
            {pieces.length > 0 && (
              <tfoot className="border-t bg-muted/30 font-medium">
                <tr>
                  <td className="px-3 py-2" colSpan={2}>
                    {t('delivery.pieceCount', { count: pieces.length })}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{grams(gross)}</td>
                  <td />
                  <td className="px-3 py-2 text-right tabular-nums">{grams(fine)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {errors.form && (
        <p role="alert" className="text-sm text-destructive">
          {errors.form}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => navigate('/bullion/inventory?tab=deliveries')}>
          {t('setup.cancel')}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {t('delivery.create')}
        </Button>
      </div>

      <StockPicker open={picking} onClose={() => setPicking(false)} onAdd={(add) => setPieces([...pieces, ...add])} query={{ metal: v.metal, location_id: v.location_id }} taken={pieces.map((p) => p.id)} />
    </form>
  );
}
