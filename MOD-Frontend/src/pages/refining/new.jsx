import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Flame, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchSelect, partyOptionsOf } from '@/components/search-select';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { grams } from '@/lib/format';
import { Field, SearchBox } from '../setup/common';
import { Segmented } from '../rates/chart';
import { TYPES } from './rules';

// New refining job: office, type, outside refinery (optional), start date, remarks; tick company
// stock of the office (or arrive with pieces ticked in Inventory). One metal per job; silver
// separation takes gold. Inputs leave stock as "in process".

const NONE = 'none';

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
const total = (list, k) => list.reduce((s, p) => s + Number(p[k] ?? 0), 0);

export default function NewJob() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const preset = useLocation().state?.pieces ?? [];
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const [office, setOffice] = useState(() => String(preset[0]?.location.id ?? (allOffices ? '' : (user?.location?.id ?? ''))));
  const [type, setType] = useState('refining');
  const [refinery, setRefinery] = useState(NONE);
  const [date, setDate] = useState('');
  const [remarks, setRemarks] = useState('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(() => new Map(preset.map((p) => [p.id, p])));
  const [errors, setErrors] = useState({});
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  const parties = useQuery({ queryKey: ['parties', 'active-all'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data });
  const q = new URLSearchParams({ page: '1', page_size: '200', status: 'in_stock', ownership: 'company', ...(office && { location_id: office }), ...(search.trim() && { search: search.trim() }) });
  const available = useQuery({ queryKey: ['stock', 'list', 'refining', office, search], queryFn: async () => (await api(`/bullion/stock?${q}`)).data, enabled: !!office });
  const start = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api('/bullion/processes', { method: 'POST', body }),
    onSuccess: (res) => {
      toast.success(t('refining.started'));
      qc.invalidateQueries({ queryKey: ['stock'] });
      qc.invalidateQueries({ queryKey: ['processes'] });
      navigate(`/bullion/refining/${res.data.id}`);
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
  const list = [...picked.values()];
  const metals = new Set(list.map((p) => p.metal));
  const submit = (e) => {
    e.preventDefault();
    const fe = {};
    if (!office) fe.office = t('signIn.required');
    if (!list.length) fe.pieces = t('refining.needPieces');
    else if (metals.size > 1) fe.pieces = t('refining.oneMetal');
    else if (type === 'silver_separation' && !metals.has('gold')) fe.pieces = t('refining.separationGold');
    setErrors(fe);
    if (Object.keys(fe).length) return;
    start.mutate({
      process_type: type,
      inventory_ids: list.map((p) => p.id),
      ...(allOffices && { location_id: Number(office) }),
      refinery_party_id: refinery === NONE ? null : Number(refinery),
      ...(date && { started_at: new Date(`${date}T12:00:00`).toISOString() }),
      remarks: remarks.trim() || null,
    });
  };
  return (
    <form noValidate onSubmit={submit} className="space-y-6">
      <div className="space-y-2">
        <Link to="/bullion/refining" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {t('refining.back')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t('refining.new')}</h1>
        <p className="text-sm text-muted-foreground">{t('refining.newSubtitle')}</p>
      </div>
      <div className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
        <Field id="job_type" label={t('refining.type')}>
          <Segmented label={t('refining.type')} value={type} onChange={setType} options={TYPES.map((x) => ({ value: x, label: t(`refining.types.${x}`) }))} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id="job_office" label={t('refining.office')} error={errors.office}>
            {allOffices ? (
              <Pick
                id="job_office"
                value={office}
                onChange={(v) => {
                  setOffice(v);
                  setPicked(new Map());
                }}
                options={(offices.data ?? []).map((o) => ({ value: String(o.id), label: `${o.name} (${o.code})` }))}
                placeholder={t('refining.pickOffice')}
              />
            ) : (
              <p id="job_office" className="py-2 text-sm font-medium">
                {user?.location?.name} ({user?.location?.code})
              </p>
            )}
          </Field>
          <Field id="job_refinery" label={t('refining.refinery')}>
            <SearchSelect id="job_refinery" value={refinery} onChange={setRefinery} options={[{ value: NONE, label: t('refining.noRefinery') }, ...(parties.data ?? []).map((p) => partyOptionsOf([p])[0])]} />
          </Field>
          <Field id="job_date" label={t('refining.startDate')}>
            <Input id="job_date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        </div>
        <Field id="job_remarks" label={t('refining.remarks')}>
          <Textarea id="job_remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
        </Field>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-label={t('refining.available')} className="space-y-3 rounded-lg border bg-card p-5 shadow-sm">
          <h2 className="text-base font-semibold">{t('refining.available')}</h2>
          <SearchBox value={search} onChange={setSearch} placeholder={t('refining.search')} />
          {(available.data ?? []).length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('refining.noAvailable')}</p>
          ) : (
            <ul className="divide-y">
              {available.data.map((p) => (
                <li key={p.id} className="flex items-center gap-3 py-2 text-sm">
                  <Checkbox aria-label={t('refining.add', { code: p.stock_code })} checked={picked.has(p.id)} onCheckedChange={() => toggle(p)} />
                  <span className="font-medium">{p.stock_code}</span>
                  <span className="text-muted-foreground">{label(t, p)}</span>
                  <span className="ml-auto tabular-nums">{grams(p.fine_weight_g)} g</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-label={t('refining.goingIn')} className="space-y-3 rounded-lg border bg-card p-5 shadow-sm">
          <h2 className="text-base font-semibold">{t('refining.goingIn')}</h2>
          {list.length === 0 ? (
            <p className={errors.pieces ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>{errors.pieces ?? t('refining.nothingPicked')}</p>
          ) : (
            <>
              <ul className="divide-y">
                {list.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 py-2 text-sm">
                    <span className="font-medium">{p.stock_code}</span>
                    <span className="text-muted-foreground">{label(t, p)}</span>
                    <span className="ml-auto tabular-nums">{grams(p.fine_weight_g)} g</span>
                    <Button type="button" variant="ghost" size="icon-xs" aria-label={t('refining.remove', { code: p.stock_code })} onClick={() => toggle(p)}>
                      <X />
                    </Button>
                  </li>
                ))}
              </ul>
              {errors.pieces && <p className="text-sm text-destructive">{errors.pieces}</p>}
            </>
          )}
          <p className="border-t pt-3 text-sm font-medium">{t('refining.total', { count: list.length, net: grams(total(list, 'net_weight_g')), fine: grams(total(list, 'fine_weight_g')) })}</p>
        </section>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => navigate('/bullion/refining')}>
          {t('setup.cancel')}
        </Button>
        <Button type="submit" disabled={start.isPending}>
          <Flame /> {t('refining.start')}
        </Button>
      </div>
    </form>
  );
}
