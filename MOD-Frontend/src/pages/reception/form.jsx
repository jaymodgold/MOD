import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchSelect, partyOptionsOf } from '@/components/search-select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { applyServerErrors } from '@/lib/form';
import { toLocalInput } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { AlertTriangle, ArrowLeft, Printer, Sparkles, X } from 'lucide-react';
import { Link } from 'react-router';
import { Field } from '../setup/common';
import { PickFiles } from './pick-files';
import { Segmented } from '../rates/chart';
import { BarsEditor } from './bars';
import { checkBars, newBar, toPiece } from './bar-rows';
import { ImageReadDialog } from './image-read-dialog';
import { imagesFromClipboard } from './clipboard-images';

// New reception (Stitch "MOD Gold — New reception"), a full page. Bars follow the Gold Settlement
// Ledger: Barre 1, 2… with weight and agreed carat, typed in rows and saved with the reception; on edit only the details change (pieces are changed on the
// reception's own page). Metal, entry type and office are fixed once saved.

const NONE = '__none';
const blank = { metal: 'gold', entry_type: 'purchase', location_id: '', party_id: '', received_at: '', agreed_purity_ppt: '', agreed_karat: '', delivered_by_name: '', delivered_by_phone: '', remarks: '' };
const orNull = (v) => (v === '' || v == null ? null : v);
// Server rule codes → the field they belong to.
const FIELD_OF = { PARTY_INACTIVE: 'party_id',OFFICE_INACTIVE: 'location_id', OFFICE_REQUIRED: 'location_id', INVENTORY_ONLY_OFFICE: 'entry_type' };

function Choice({ name, control, label, options, disabled, rules, error, placeholder, search }) {
  return (
    <Controller
      name={name}
      control={control}
      rules={rules}
      render={({ field }) => search ? (
        <SearchSelect id={name} value={field.value} onChange={field.onChange} options={options} placeholder={placeholder} ariaLabel={label} invalid={!!error} disabled={disabled} />
      ) : (
        <Select value={field.value || undefined} onValueChange={(v) => v && field.onChange(v === NONE ? '' : v)} disabled={disabled}>
          <SelectTrigger id={name} className="w-full" aria-label={label} aria-invalid={!!error}>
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
      )}
    />
  );
}

export default function ReceptionFormPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isNew = !id;
  const back = isNew ? '/bullion/reception' : `/bullion/reception/${id}`;
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const [bars, setBars] = useState(() => [newBar()]);
  const [barErrors, setBarErrors] = useState({});
  const [files, setFiles] = useState([]);
  const [reading, setReading] = useState(false);
  const [pasted, setPasted] = useState([]);
  const [ai, setAi] = useState(null);

  const existing = useQuery({ queryKey: ['receptions', 'one', id], queryFn: async () => (await api(`/bullion/receptions/${id}`)).data, enabled: !isNew });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: isNew && allOffices });
  const parties = useQuery({ queryKey: ['parties', 'pick'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data });

  const { register, control, handleSubmit, reset, setValue, getValues, setError, formState: { errors } } = useForm({ defaultValues: { ...blank, received_at: toLocalInput() } });
  const [locationId, agreedKarat] = useWatch({ control, name: ['location_id', 'agreed_karat'] });
  useEffect(() => {
    const r = existing.data;
    if (r) {
      reset({
        metal: r.metal, entry_type: r.entry_type, location_id: String(r.location.id), party_id: String(r.party.id),
        received_at: toLocalInput(r.received_at), agreed_purity_ppt: r.agreed_purity_ppt == null ? '' : String(Number(r.agreed_purity_ppt)), agreed_karat: r.agreed_karat == null ? '' : String(Number(r.agreed_karat)), delivered_by_name: r.delivered_by_name ?? '', delivered_by_phone: r.delivered_by_phone ?? '', remarks: r.remarks ?? '',
      });
    }
  }, [existing.data, reset]);

  // Ctrl+V of a picture anywhere on a new reception opens "Create from image" with it (while the dialog
  // is open it takes the paste itself).
  useEffect(() => {
    if (!isNew || reading) return undefined;
    const onPaste = (e) => {
      const pics = imagesFromClipboard(e.clipboardData);
      if (!pics.length) return;
      e.preventDefault();
      setPasted(pics);
      setReading(true);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [isNew, reading]);

  // An inventory-only office makes inventory-only receptions only.
  const office = allOffices ? offices.data?.find((o) => String(o.id) === locationId) : user?.location;
  const inventoryOnly = isNew && !!office?.bullion_inventory_only;
  useEffect(() => {
    if (inventoryOnly) setValue('entry_type', 'inventory_only');
  }, [inventoryOnly, setValue]);

  const save = useMutation({
    meta: { silent: true },
    mutationFn: (v) => {
      const header = {
        party_id: Number(v.party_id), // the agent comes from the supplier/customer, on the server
        received_at: v.received_at ? new Date(v.received_at).toISOString() : undefined,
        agreed_purity_ppt: orNull(v.agreed_purity_ppt),
        agreed_karat: orNull(v.agreed_karat),
        delivered_by_name: orNull(v.delivered_by_name), delivered_by_phone: orNull(v.delivered_by_phone), remarks: orNull(v.remarks),
      };
      if (!isNew) return api(`/bullion/receptions/${id}`, { method: 'PATCH', body: header });
      return api('/bullion/receptions', {
        method: 'POST',
        body: { ...header, metal: v.metal, entry_type: v.entry_type, ...(allOffices && { location_id: Number(v.location_id) }), items: bars.map(toPiece) },
      }).then(async (res) => {
        for (const f of files) {
          const body = new FormData();
          body.append('table_name', 'bullion_reception');
          body.append('record_id', String(res.data.id));
          body.append('file', f);
          await api('/attachments', { method: 'POST', body }).catch(() => toast.error(t('reception.fileFailed', { name: f.name })));
        }
        return res;
      });
    },
    onSuccess: (res) => {
      toast.success(isNew ? t('reception.created', { no: res.data.reception_no }) : t('setup.saved'));
      qc.invalidateQueries({ queryKey: ['receptions'] });
      navigate(`/bullion/reception/${res.data.id}`);
    },
    onError: (e) => {
      if (FIELD_OF[e.code]) setError(FIELD_OF[e.code], { type: 'server', message: e.message });
      else if (e.fields?.length) applyServerErrors(e, setError);
      else toast.error(e.message);
    },
  });

  if (!isNew && existing.isPending) return <Skeleton className="h-60" />;
  const req = { required: t('signIn.required') };
  const partyOptions = (parties.data ?? []).filter((p) => p.approval_status !== 'rejected').map((p) => partyOptionsOf([p])[0]);
  if (existing.data && !partyOptions.some((o) => o.value === String(existing.data.party.id))) {
    partyOptions.push({ value: String(existing.data.party.id), label: existing.data.party.name });
  }

  // The values read from an image fill the form; nothing is saved until the user presses Save.
  const applyDraft = (d, sentFiles, partyId) => {
    if (partyId) setValue('party_id', partyId, { shouldValidate: true });
    if (d.metal) setValue('metal', d.metal);
    if (d.document_date) setValue('received_at', `${d.document_date}T12:00`);
    if (d.agreed_karat) setValue('agreed_karat', d.agreed_karat);
    if (d.agreed_purity_ppt) setValue('agreed_purity_ppt', d.agreed_purity_ppt);
    if (d.delivered_by_name) setValue('delivered_by_name', d.delivered_by_name);
    const line = d.source_reference ? t('aiRead.source', { source: d.source_reference }) : '';
    setValue('remarks', [getValues('remarks'), line].filter(Boolean).join('\n').slice(0, 1000));
    setBars(
      d.pieces.map((p) => ({
        ...newBar(d.agreed_karat ?? ''),
        weight: p.weight ?? '',
        karat: p.karat ?? d.agreed_karat ?? '',
        water: p.water_weight_g ?? '',
        density: p.density ?? '',
        check: p.uncertain ? p.note || true : false,
      }))
    );
    setBarErrors({});
    setFiles((f) => [...f, ...sentFiles]);
    setAi({ warnings: d.warnings, notes: d.notes });
    setReading(false);
  };

  const submit = handleSubmit((v) => {
    if (isNew) {
      if (!bars.length) return toast.error(t('reception.needPiece'));
      const errs = checkBars(bars, t);
      setBarErrors(errs);
      if (Object.keys(errs).length) return toast.error(t('bars.fix'));
    }
    save.mutate(v);
  });
  const toggles = (
    <div className="flex flex-wrap items-center gap-3">
      <Controller
        name="metal"
        control={control}
        render={({ field }) => (
          <Segmented label={t('reception.metal')} value={field.value} onChange={isNew ? field.onChange : () => {}} options={['gold', 'silver'].map((v) => ({ value: v, label: t(`metal.${v}`) }))} />
        )}
      />
      <Controller
        name="entry_type"
        control={control}
        render={({ field }) => (
          <Segmented label={t('reception.entryType')} value={field.value} onChange={isNew && !inventoryOnly ? field.onChange : () => {}} options={['purchase', 'inventory_only'].map((v) => ({ value: v, label: t(`reception.entry.${v}`) }))} />
        )}
      />
    </div>
  );
  return (
    <form noValidate onSubmit={submit} className="space-y-6">
      <div className="space-y-2">
        <Link to={back} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="size-4" /> {isNew ? t('nav.reception') : existing.data?.reception_no}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">{isNew ? t('reception.new') : t('reception.editDetails', { no: existing.data?.reception_no })}</h1>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => navigate(back)}>
              {t('setup.cancel')}
            </Button>
            {isNew && (
              <Button type="button" variant="outline" onClick={() => (setPasted([]), setReading(true))}>
                <Sparkles /> {t('aiRead.button')}
              </Button>
            )}
            {isNew ? (
              <Button type="button" variant="outline" disabled title={t('reception.printAfterSave')}>
                <Printer /> {t('reception.printSlip')}
              </Button>
            ) : (
              <Button type="button" variant="outline" asChild>
                <a href={`/print/bullion/reception/${id}`} target="_blank" rel="noreferrer">
                  <Printer /> {t('reception.printSlip')}
                </a>
              </Button>
            )}
            <Button type="submit" disabled={save.isPending}>
              {isNew ? t('reception.save') : t('setup.save')}
            </Button>
          </div>
        </div>
      </div>
      <section className="overflow-hidden rounded-lg border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
          <h2 className="text-base font-semibold">{t('reception.details')}</h2>
          {toggles}
        </div>
        <div className="grid gap-x-4 gap-y-5 p-5 sm:grid-cols-6">
          <div className="sm:col-span-3">
            <Field id="party_id" label={t('reception.supplier')} error={errors.party_id?.message}>
              <div className="flex gap-2">
                <div className="min-w-0 flex-1">
                  <Choice search name="party_id" control={control} label={t('reception.supplier')} options={partyOptions} rules={req} error={errors.party_id} placeholder={t('reception.pickSupplier')} />
                </div>
                {can(user, 'bullion', 'parties.manage') && (
                  <Button type="button" variant="outline" asChild>
                    <Link to="/bullion/parties/new">+ {t('reception.newSupplier')}</Link>
                  </Button>
                )}
              </div>
            </Field>
          </div>
          {allOffices && (
            <div className="sm:col-span-2">
              <Field id="location_id" label={t('reception.office')} error={errors.location_id?.message} hint={isNew ? undefined : t('reception.fixed')}>
                {isNew ? (
                  <Choice name="location_id" control={control} label={t('reception.office')} options={(offices.data ?? []).map((o) => ({ value: String(o.id), label: `${o.name} (${o.code})` }))} rules={req} error={errors.location_id} placeholder={t('departments.pickOffice')} />
                ) : (
                  <Input id="location_id" value={existing.data?.location.name ?? ''} disabled readOnly />
                )}
              </Field>
            </div>
          )}
          <div className={allOffices ? 'sm:col-span-2' : 'sm:col-span-3'}>
            <Field id="received_at" label={t('reception.receivedAt')} error={errors.received_at?.message}>
              <Input id="received_at" type="datetime-local" {...register('received_at', req)} />
            </Field>
          </div>
          <div className={allOffices ? 'sm:col-span-2' : 'sm:col-span-3'}>
            <Field id="delivered_by_name" label={t('reception.deliveredBy')}>
              <Input id="delivered_by_name" {...register('delivered_by_name')} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field id="delivered_by_phone" label={t('reception.deliveredPhone')}>
              <Input id="delivered_by_phone" type="tel" {...register('delivered_by_phone')} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field id="agreed_purity_ppt" label={t('bars.agreedPurity')} error={errors.agreed_purity_ppt?.message} hint={t('bars.agreedPurityHint')}>
              <Input
                id="agreed_purity_ppt"
                inputMode="decimal"
                placeholder="995"
                {...register('agreed_purity_ppt', {
                  pattern: { value: /^\d+(\.\d{1,3})?$/, message: t('bars.badPurity') },
                  validate: (x) => !x || (Number(x) > 0 && Number(x) <= 1000) || t('bars.badPurity'),
                })}
              />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field id="agreed_karat" label={t('bars.agreed')} error={errors.agreed_karat?.message} hint={t('bars.agreedHint')}>
              <Input
                id="agreed_karat"
                inputMode="decimal"
                placeholder="22"
                {...register('agreed_karat', {
                  pattern: { value: /^\d+(\.\d{1,3})?$/, message: t('bars.badKarat') },
                  validate: (x) => !x || (Number(x) > 0 && Number(x) <= 24) || t('bars.badKarat'),
                  // New bars start with it; unsaved bars that are empty or still carry the old agreed
                  // carat follow it. Saved bars and carats typed by hand keep their value.
                  onChange: (e) => setBars((rows) => rows.map((r) => (!r.id && (!r.karat || r.karat === (agreedKarat ?? '')) ? { ...r, karat: e.target.value } : r))),
                })}
              />
            </Field>
          </div>
          {isNew && (
            <div className="sm:col-span-2">
              <Field id="files" label={t('reception.photosDocs')}>
                <PickFiles files={files} onChange={setFiles} />
              </Field>
            </div>
          )}
          <div className="sm:col-span-6">
            <Field id="remarks" label={t('reception.remarks')}>
              <Textarea id="remarks" rows={2} {...register('remarks')} />
            </Field>
          </div>
        </div>
      </section>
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
          {ai.notes && <p className="text-xs text-muted-foreground">{ai.notes}</p>}
        </section>
      )}
      {isNew && <BarsEditor title={t('bars.title')} rows={bars} onChange={setBars} defaultKarat={agreedKarat} errors={barErrors} />}
      {reading && <ImageReadDialog parties={parties.data} initialFiles={pasted} onApply={applyDraft} onClose={() => setReading(false)} />}
    </form>
  );
}
