import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Skeleton } from '@/components/ui/skeleton';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { applyServerErrors } from '@/lib/form';
import { Field, FormPage, FormScreen } from '../setup/common';
import { Segmented } from '../rates/chart';
import { seesSuppliers } from './helpers';

// "New supplier / customer" form from the Stitch design, as a full page. Same form edits a party.

const NONE = 'none';
const blank = { party_type: 'customer', entity_type: 'company', name: '', contact_person: '', phone: '', email: '', address: '', city: '', country: '', agent_id: NONE, is_active: true };

/** Same name or phone already on file: a warning while typing, never a block. */
function useDuplicates(name, phone, excludeId) {
  const [q, setQ] = useState({ name: '', phone: '' });
  useEffect(() => {
    const id = setTimeout(() => setQ({ name: name.trim(), phone: phone.trim() }), 400);
    return () => clearTimeout(id);
  }, [name, phone]);
  return useQuery({
    queryKey: ['parties', 'duplicates', q, excludeId],
    queryFn: async () => {
      const p = new URLSearchParams();
      if (q.name.length >= 3) p.set('name', q.name);
      if (q.phone.length >= 6) p.set('phone', q.phone);
      if (excludeId) p.set('exclude_id', excludeId);
      return (await api(`/parties/duplicates?${p}`)).data;
    },
    enabled: q.name.length >= 3 || q.phone.length >= 6,
  });
}

function PartyForm({ target, onClose, onSaved, back, sheet, open }) {
  const Shell = sheet ? FormScreen : FormPage;
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const qc = useQueryClient();
  const isNew = target === 'new';
  const suppliers = seesSuppliers(user);
  const agents = useQuery({
    queryKey: ['agents', 'active'],
    queryFn: async () => (await api('/agents?status=active&page_size=200')).data,
    enabled: !!target && can(user, module, 'agents.view'),
  });
  const { register, control, handleSubmit, reset, setError, formState: { errors } } = useForm({ defaultValues: blank });
  useEffect(() => {
    if (!isNew && target) {
      reset({
        ...blank,
        ...Object.fromEntries(Object.keys(blank).map((k) => [k, target[k] ?? blank[k]])),
        agent_id: target.agent_id ? String(target.agent_id) : NONE,
        is_active: !!target.is_active,
      });
    } else reset(blank);
  }, [target, isNew, reset]);
  const [name, phone] = useWatch({ control, name: ['name', 'phone'] });
  const dups = useDuplicates(name ?? '', phone ?? '', isNew ? null : target?.id);

  const save = useMutation({
    mutationFn: (v) => {
      const body = { ...v, agent_id: v.agent_id === NONE ? null : Number(v.agent_id) };
      if (isNew) delete body.is_active;
      return isNew ? api('/parties', { method: 'POST', body }) : api(`/parties/${target.id}`, { method: 'PATCH', body });
    },
    onSuccess: (res) => {
      const p = res.data;
      toast.success(p.approval_status === 'pending' ? t('parties.sentForApproval', { code: p.party_code }) : t('parties.savedCode', { code: p.party_code }));
      qc.invalidateQueries({ queryKey: ['parties'] });
      qc.invalidateQueries({ queryKey: ['approvals'] });
      onSaved(p);
    },
    onError: (e) => applyServerErrors(e, setError),
  });
  const req = { required: t('signIn.required') };
  const types = (suppliers ? ['supplier', 'customer', 'both'] : ['customer']).map((v) => ({ value: v, label: t(`parties.type.${v}`) }));

  return (
    <Shell
      open={open}
      title={isNew ? t('parties.new') : t('parties.edit')}
      back={back}
      backLabel={isNew ? t('nav.parties') : target?.name}
      description={isNew ? undefined : target?.party_code}
      onClose={onClose}
      onSubmit={handleSubmit((v) => save.mutate(v))}
      saving={save.isPending}
    >
      {!isNew && target?.approval_request && (
        <p className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          {t(`parties.approvalNote.${target.approval_request.status}`)}{' '}
          <Link className="font-medium underline" to={`/${module}/approvals`}>
            {t('parties.openApprovals')}
          </Link>
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Controller
          name="party_type"
          control={control}
          render={({ field }) => (
            <div className="space-y-2">
              <p className="text-sm font-medium">{t('parties.partyType')}</p>
              <Segmented label={t('parties.partyType')} options={types} value={field.value} onChange={field.onChange} />
            </div>
          )}
        />
        <Controller
          name="entity_type"
          control={control}
          render={({ field }) => (
            <div className="space-y-2">
              <p className="text-sm font-medium">{t('parties.entityType')}</p>
              <Segmented
                label={t('parties.entityType')}
                options={['individual', 'company'].map((v) => ({ value: v, label: t(`parties.entity.${v}`) }))}
                value={field.value}
                onChange={field.onChange}
              />
            </div>
          )}
        />
      </div>
      <Field id="name" label={t('parties.name')} error={errors.name?.message}>
        <Input id="name" {...register('name', req)} />
      </Field>
      {dups.data?.length > 0 && (
        <div role="status" className="space-y-1 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <p className="flex items-center gap-2 font-medium">
            <AlertTriangle className="size-4 text-warning" /> {t('parties.possibleDuplicates')}
          </p>
          <ul className="list-inside list-disc text-muted-foreground">
            {dups.data.map((d) => (
              <li key={d.id}>
                {d.party_code} — {d.name}
                {d.phone ? ` · ${d.phone}` : ''}
                {!d.is_active ? ` · ${t('setup.inactive')}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="contact_person" label={t('parties.contact')}>
          <Input id="contact_person" {...register('contact_person')} />
        </Field>
        <Field id="phone" label={t('offices.phone')}>
          <Input id="phone" type="tel" {...register('phone')} />
        </Field>
        <Field id="email" label={t('offices.email')} error={errors.email?.message} className="sm:col-span-2">
          <Input id="email" type="email" {...register('email')} />
        </Field>
        <Field id="address" label={t('offices.address')} className="sm:col-span-2">
          <Input id="address" {...register('address')} />
        </Field>
        <Field id="city" label={t('offices.city')}>
          <Input id="city" {...register('city')} />
        </Field>
        <Field id="country" label={t('offices.country')}>
          <Input id="country" {...register('country')} />
        </Field>
        <Field id="agent_id" label={t('parties.agent')} error={errors.agent_id?.message} className="sm:col-span-2">
          <Controller
            name="agent_id"
            control={control}
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange} disabled={!agents.data && !target?.agent}>
                <SelectTrigger id="agent_id" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t('parties.direct')}</SelectItem>
                  {(agents.data ?? []).map((a) => (
                    <SelectItem key={a.id} value={String(a.id)}>
                      {a.name}
                    </SelectItem>
                  ))}
                  {target?.agent && !(agents.data ?? []).some((a) => a.id === target.agent.id) && (
                    <SelectItem value={String(target.agent.id)}>{target.agent.name}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            )}
          />
        </Field>
      </div>
      {!isNew && (
        <Controller
          name="is_active"
          control={control}
          render={({ field }) => (
            <div className="flex items-center justify-between gap-4 border-t pt-4">
              <div>
                <label htmlFor="is_active" className="font-medium">
                  {t('setup.active')}
                </label>
                {target?.approval_status === 'rejected' && <p className="text-xs text-muted-foreground">{t('parties.rejectedHint')}</p>}
              </div>
              <Switch id="is_active" checked={field.value} onCheckedChange={field.onChange} disabled={target?.approval_status === 'rejected'} />
            </div>
          )}
        />
      )}
    </Shell>
  );
}

/** The "New supplier / customer" side panel over the list (Stitch). */
export function NewPartyPanel({ open }) {
  const { module } = useParams();
  const navigate = useNavigate();
  const back = `/${module}/parties`;
  return <PartyForm sheet open={open} target="new" back={back} onClose={() => navigate(back)} onSaved={(p) => navigate(`/${module}/parties/${p.id}`, { replace: true })} />;
}

/** /<module>/parties/new and /<module>/parties/:id/edit; saving opens the profile. */
export function PartyFormPage() {
  const { module, id } = useParams();
  const navigate = useNavigate();
  const isNew = !id;
  const q = useQuery({ queryKey: ['parties', 'one', id], queryFn: async () => (await api(`/parties/${id}`)).data, enabled: !isNew });
  if (!isNew && q.isPending) return <Skeleton className="mx-auto h-96 max-w-3xl" />;
  const back = isNew ? `/${module}/parties` : `/${module}/parties/${id}`;
  return (
    <PartyForm
      target={isNew ? 'new' : q.data}
      back={back}
      onClose={() => navigate(back)}
      onSaved={(p) => navigate(`/${module}/parties/${p.id}`, { replace: true })}
    />
  );
}
