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
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { applyServerErrors } from '@/lib/form';
import { toLocalInput } from '@/lib/format';
import { Field, FormPage } from '../setup/common';
import { Segmented } from '../rates/chart';
import { BarsEditor } from './bars';
import { checkBars, newBar, toPiece } from './bar-rows';

// New reception (Stitch "MOD Gold — New reception"), a full page. Bars follow the Gold Settlement
// Ledger: Barre 1, 2… with weight and agreed carat, typed in rows and saved with the reception; on edit only the details change (pieces are changed on the
// reception's own page). Metal, entry type and office are fixed once saved.

const NONE = '__none';
const blank = { metal: 'gold', entry_type: 'purchase', location_id: '', party_id: '', agent_id: '', received_at: '', agreed_karat: '', delivered_by_name: '', delivered_by_phone: '', remarks: '' };
const orNull = (v) => (v === '' || v == null ? null : v);
// Server rule codes → the field they belong to.
const FIELD_OF = { PARTY_INACTIVE: 'party_id', AGENT_INACTIVE: 'agent_id', OFFICE_INACTIVE: 'location_id', OFFICE_REQUIRED: 'location_id', INVENTORY_ONLY_OFFICE: 'entry_type' };

function Choice({ name, control, label, options, disabled, rules, error, placeholder }) {
  return (
    <Controller
      name={name}
      control={control}
      rules={rules}
      render={({ field }) => (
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

  const existing = useQuery({ queryKey: ['receptions', 'one', id], queryFn: async () => (await api(`/bullion/receptions/${id}`)).data, enabled: !isNew });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: isNew && allOffices });
  const parties = useQuery({ queryKey: ['parties', 'pick'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data });
  const agents = useQuery({ queryKey: ['agents', 'active'], queryFn: async () => (await api('/agents?status=active&page_size=200')).data });

  const { register, control, handleSubmit, reset, setValue, setError, formState: { errors } } = useForm({ defaultValues: { ...blank, received_at: toLocalInput() } });
  const [locationId, agreedKarat] = useWatch({ control, name: ['location_id', 'agreed_karat'] });
  useEffect(() => {
    const r = existing.data;
    if (r) {
      reset({
        metal: r.metal, entry_type: r.entry_type, location_id: String(r.location.id), party_id: String(r.party.id), agent_id: r.agent ? String(r.agent.id) : '',
        received_at: toLocalInput(r.received_at), agreed_karat: r.agreed_karat == null ? '' : String(Number(r.agreed_karat)), delivered_by_name: r.delivered_by_name ?? '', delivered_by_phone: r.delivered_by_phone ?? '', remarks: r.remarks ?? '',
      });
    }
  }, [existing.data, reset]);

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
        party_id: Number(v.party_id), agent_id: v.agent_id ? Number(v.agent_id) : null,
        received_at: v.received_at ? new Date(v.received_at).toISOString() : undefined,
        agreed_karat: orNull(v.agreed_karat),
        delivered_by_name: orNull(v.delivered_by_name), delivered_by_phone: orNull(v.delivered_by_phone), remarks: orNull(v.remarks),
      };
      if (!isNew) return api(`/bullion/receptions/${id}`, { method: 'PATCH', body: header });
      return api('/bullion/receptions', {
        method: 'POST',
        body: { ...header, metal: v.metal, entry_type: v.entry_type, ...(allOffices && { location_id: Number(v.location_id) }), items: bars.map(toPiece) },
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
  const partyOptions = (parties.data ?? []).filter((p) => p.approval_status !== 'rejected').map((p) => ({ value: String(p.id), label: `${p.name} (${p.party_code})` }));
  if (existing.data && !partyOptions.some((o) => o.value === String(existing.data.party.id))) {
    partyOptions.push({ value: String(existing.data.party.id), label: existing.data.party.name });
  }
  const agentOptions = [{ value: NONE, label: t('parties.direct') }, ...(agents.data ?? []).map((a) => ({ value: String(a.id), label: `${a.name} (${a.agent_code})` }))];

  return (
    <>
      <FormPage
        title={isNew ? t('reception.new') : t('reception.editDetails', { no: existing.data?.reception_no })}
        back={back}
        backLabel={isNew ? t('nav.reception') : existing.data?.reception_no}
        onClose={() => navigate(back)}
        onSubmit={handleSubmit((v) => {
          if (isNew) {
            if (!bars.length) return toast.error(t('reception.needPiece'));
            const errs = checkBars(bars, t);
            setBarErrors(errs);
            if (Object.keys(errs).length) return toast.error(t('bars.fix'));
          }
          save.mutate(v);
        })}
        saving={save.isPending}
        saveLabel={isNew ? t('reception.save') : t('setup.save')}
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="metal" label={t('reception.metal')} hint={isNew ? undefined : t('reception.fixed')}>
            <Controller
              name="metal"
              control={control}
              render={({ field }) => (
                <Segmented label={t('reception.metal')} value={field.value} onChange={isNew ? field.onChange : () => {}} options={['gold', 'silver'].map((v) => ({ value: v, label: t(`metal.${v}`) }))} />
              )}
            />
          </Field>
          <Field id="entry_type" label={t('reception.entryType')} error={errors.entry_type?.message} hint={inventoryOnly ? t('reception.inventoryOnlyOffice') : isNew ? undefined : t('reception.fixed')}>
            <Controller
              name="entry_type"
              control={control}
              render={({ field }) => (
                <Segmented
                  label={t('reception.entryType')}
                  value={field.value}
                  onChange={isNew && !inventoryOnly ? field.onChange : () => {}}
                  options={['purchase', 'inventory_only'].map((v) => ({ value: v, label: t(`reception.entry.${v}`) }))}
                />
              )}
            />
          </Field>
          <Field id="party_id" label={t('reception.supplier')} error={errors.party_id?.message}>
            <Choice name="party_id" control={control} label={t('reception.supplier')} options={partyOptions} rules={req} error={errors.party_id} placeholder={t('reception.pickSupplier')} />
          </Field>
          <Field id="agent_id" label={t('parties.agent')} error={errors.agent_id?.message}>
            <Choice name="agent_id" control={control} label={t('parties.agent')} options={agentOptions} placeholder={t('parties.direct')} />
          </Field>
          {allOffices && (
            <Field id="location_id" label={t('reception.office')} error={errors.location_id?.message} hint={isNew ? undefined : t('reception.fixed')}>
              {isNew ? (
                <Choice
                  name="location_id"
                  control={control}
                  label={t('reception.office')}
                  options={(offices.data ?? []).map((o) => ({ value: String(o.id), label: `${o.name} (${o.code})` }))}
                  rules={req}
                  error={errors.location_id}
                  placeholder={t('departments.pickOffice')}
                />
              ) : (
                <Input id="location_id" value={existing.data?.location.name ?? ''} disabled readOnly />
              )}
            </Field>
          )}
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
          <Field id="received_at" label={t('reception.receivedAt')} error={errors.received_at?.message}>
            <Input id="received_at" type="datetime-local" {...register('received_at', req)} />
          </Field>
          <Field id="delivered_by_name" label={t('reception.deliveredBy')}>
            <Input id="delivered_by_name" {...register('delivered_by_name')} />
          </Field>
          <Field id="delivered_by_phone" label={t('reception.deliveredPhone')}>
            <Input id="delivered_by_phone" type="tel" {...register('delivered_by_phone')} />
          </Field>
        </div>
        <Field id="remarks" label={t('reception.remarks')}>
          <Textarea id="remarks" rows={2} {...register('remarks')} />
        </Field>
        {isNew && (
          <div className="space-y-3 border-t pt-5">
            <h2 className="text-lg font-semibold">{t('bars.title')}</h2>
            <BarsEditor rows={bars} onChange={setBars} defaultKarat={agreedKarat} errors={barErrors} />
          </div>
        )}
      </FormPage>
    </>
  );
}
