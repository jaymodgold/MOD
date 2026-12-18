import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { grams, shortDate } from '@/lib/format';
import { Field } from '../setup/common';
import { Segmented } from '../rates/chart';

// New lab lot as a full page (the Queue's ticks stay as a shortcut): the lab, the office and metal,
// then the waiting bars grouped by reception (open or close a reception, tick it whole or bar by
// bar, search by reception or supplier), with a running total.

const weightOf = (p) => Number(p.office_gross_weight_g ?? p.declared_gross_weight_g ?? 0);

function ReceptionGroup({ g, picked, setPicked }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(true);
  const ids = g.bars.map((p) => p.id);
  const on = ids.filter((id) => picked.includes(id)).length;
  const toggleAll = (checked) => setPicked(checked ? [...new Set([...picked, ...ids])] : picked.filter((id) => !ids.includes(id)));
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex items-center gap-2 bg-muted/50 px-3 py-2 text-sm">
        <Checkbox aria-label={t('lots.selectAll', { no: g.reception.reception_no })} checked={on === ids.length ? true : on ? 'indeterminate' : false} onCheckedChange={(c) => toggleAll(c === true)} />
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={t(open ? 'lots.collapse' : 'lots.expand', { no: g.reception.reception_no })} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <Chevron className="size-4 shrink-0" />
          <span className="font-medium">{g.reception.reception_no}</span>
          <span className="truncate text-xs text-muted-foreground">
            {g.reception.party.name} · {shortDate(g.reception.received_at)}
          </span>
        </button>
        <span className="text-xs tabular-nums text-muted-foreground">{`${on} / ${ids.length}`}</span>
      </div>
      {open && (
        <ul className="divide-y">
          {g.bars.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <Checkbox aria-label={t('lots.selectBar', { no: g.reception.reception_no, n: p.line_no })} checked={picked.includes(p.id)} onCheckedChange={(c) => setPicked(c === true ? [...picked, p.id] : picked.filter((x) => x !== p.id))} />
              <span className="w-20 shrink-0">{t('bars.ref', { n: p.line_no })}</span>
              <span className="flex-1 tabular-nums">{grams(weightOf(p))} g</span>
              <span className="tabular-nums text-muted-foreground">{p.declared_karat == null ? '—' : `${Number(p.declared_karat)} K`}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function NewLotPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const [labId, setLabId] = useState('');
  const [metal, setMetal] = useState('gold');
  const [officeId, setOfficeId] = useState(allOffices ? '' : String(user?.location?.id ?? ''));
  const [remarks, setRemarks] = useState('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState([]);
  const [errors, setErrors] = useState({});

  const labs = useQuery({ queryKey: ['labs', 'active'], queryFn: async () => (await api('/labs?status=active&page_size=200')).data });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  const waiting = useQuery({ queryKey: ['lab', 'queue', 'received'], queryFn: async () => (await api('/bullion/lab/queue?page_size=200&status=received')).data });

  // Waiting bars of the chosen office and metal, in no lot, grouped by reception (oldest first).
  const text = search.trim().toLowerCase();
  const groups = [];
  for (const p of waiting.data ?? []) {
    const r = p.reception;
    if (p.lot || p.status !== 'received' || r.metal !== metal || String(r.location.id) !== officeId) continue;
    if (text && !`${r.reception_no} ${r.party.name}`.toLowerCase().includes(text)) continue;
    let g = groups.find((x) => x.reception.id === r.id);
    if (!g) groups.push((g = { reception: r, bars: [] }));
    g.bars.push(p);
  }
  const visible = groups.flatMap((g) => g.bars);
  const chosen = (waiting.data ?? []).filter((p) => picked.includes(p.id));
  const total = chosen.reduce((a, p) => a + weightOf(p), 0);
  // Bars of another office or metal cannot stay ticked.
  const changeScope = (set) => (v) => (set(v), setPicked([]));

  const create = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      api('/bullion/lab/lots', {
        method: 'POST',
        body: { lot_type: 'lot', lab_id: Number(labId), metal, location_id: Number(officeId), remarks: remarks.trim() || null, items: picked.map((id) => ({ reception_item_id: id })) },
      }),
    onSuccess: (res) => {
      toast.success(t('lots.created', { no: res.data.lot_no }));
      qc.invalidateQueries({ queryKey: ['lab'] });
      qc.invalidateQueries({ queryKey: ['receptions'] });
      navigate(`/bullion/lab/lots/${res.data.id}`);
    },
    onError: (e) => {
      setErrors({ form: e.message });
      toast.error(e.message);
    },
  });

  const submit = (e) => {
    e.preventDefault();
    const fe = {};
    if (!labId) fe.lab = t('lots.pickLab');
    if (!officeId) fe.office = t('signIn.required');
    if (!picked.length) fe.bars = t('lots.pickBars');
    setErrors(fe);
    if (Object.keys(fe).length) return;
    create.mutate();
  };

  const back = '/bullion/lab?tab=lots';
  return (
    <form noValidate onSubmit={submit} className="mx-auto w-full max-w-5xl space-y-6">
      <div className="space-y-2">
        <Link to={back} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {t('lots.title')}
        </Link>
        <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t('lots.new')}</h1>
      </div>

      <section className="rounded-lg border bg-card shadow-sm">
        <h2 className="border-b px-5 py-4 text-base font-semibold">{t('lots.lotDetails')}</h2>
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field id="lab_id" label={t('lots.lab')} error={errors.lab}>
            <Select value={labId || undefined} onValueChange={(v) => (setLabId(v), setErrors((e) => ({ ...e, lab: undefined })))}>
              <SelectTrigger id="lab_id" className="w-full" aria-invalid={!!errors.lab}>
                <SelectValue placeholder={labs.isPending ? '…' : t('lots.pickLab')} />
              </SelectTrigger>
              <SelectContent position="popper">
                {(labs.data ?? []).map((l) => (
                  <SelectItem key={l.id} value={String(l.id)}>
                    {l.name} ({l.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="metal" label={t('reception.metal')}>
            <Segmented full label={t('reception.metal')} value={metal} onChange={changeScope(setMetal)} options={['gold', 'silver'].map((x) => ({ value: x, label: t(`metal.${x}`) }))} />
          </Field>
          {allOffices && (
            <Field id="office_id" label={t('reception.office')} error={errors.office}>
              <Select value={officeId || undefined} onValueChange={changeScope(setOfficeId)}>
                <SelectTrigger id="office_id" className="w-full" aria-invalid={!!errors.office}>
                  <SelectValue placeholder={t('departments.pickOffice')} />
                </SelectTrigger>
                <SelectContent position="popper">
                  {(offices.data ?? []).map((o) => (
                    <SelectItem key={o.id} value={String(o.id)}>
                      {o.name} ({o.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <Field id="lot_remarks" label={t('reception.remarks')} className="sm:col-span-2">
            <Textarea id="lot_remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </Field>
        </div>
      </section>

      <section className="rounded-lg border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
          <h2 className="text-base font-semibold">{t('lots.waitingBars')}</h2>
          <Input aria-label={t('lots.searchBars')} placeholder={t('lots.searchBars')} className="w-full sm:w-72" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="space-y-3 p-5">
          {!officeId ? (
            <p className="text-sm text-muted-foreground">{t('lots.pickOfficeFirst')}</p>
          ) : waiting.isPending ? (
            <p className="text-sm text-muted-foreground">…</p>
          ) : !groups.length ? (
            <p className="text-sm text-muted-foreground">{t('lots.nothingWaiting')}</p>
          ) : (
            <>
              <div className="flex items-center gap-3 text-sm">
                <Button type="button" variant="outline" size="xs" onClick={() => setPicked([...new Set([...picked, ...visible.map((p) => p.id)])])}>
                  {t('lots.tickAllShown')}
                </Button>
                <Button type="button" variant="ghost" size="xs" disabled={!picked.length} onClick={() => setPicked([])}>
                  {t('lots.clear')}
                </Button>
              </div>
              {groups.map((g) => (
                <ReceptionGroup key={g.reception.id} g={g} picked={picked} setPicked={setPicked} />
              ))}
            </>
          )}
          {errors.bars && (
            <p role="alert" className="text-sm text-destructive">
              {errors.bars}
            </p>
          )}
        </div>
      </section>

      <div className="sticky bottom-0 z-20 -mx-4 -mb-4 flex flex-wrap items-center justify-between gap-3 border-t bg-card px-4 py-3 sm:-mx-6 sm:-mb-6 sm:px-6">
        <div className="space-y-0.5 text-sm">
          <span className="tabular-nums">{t('lots.pickedTotal', { count: picked.length, g: grams(total) })}</span>
          {errors.form && <p className="text-xs text-destructive">{errors.form}</p>}
        </div>
        <div className="flex items-center gap-2.5">
          <Button type="button" variant="outline" onClick={() => navigate(back)}>
            {t('setup.cancel')}
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {t('lots.create')}
          </Button>
        </div>
      </div>
    </form>
  );
}
