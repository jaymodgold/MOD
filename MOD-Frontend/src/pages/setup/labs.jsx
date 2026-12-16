import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { Controller, useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { applyServerErrors } from '@/lib/form';
import { ActiveBadge, Field, FormScreen, PageHeader, SearchBox, Table } from './common';

// Laboratories (B2.5): the labs lots are sent to. Kept by the Inventory Manager and Admin
// without approval; everyone signed in can see them. Same list + pop-up form as Departments.

const ALL = 'all';
const blank = { code: '', name: '', contact_person: '', phone: '', email: '', address: '', is_active: true };
const orNull = (v) => (v === '' || v == null ? null : v);

function LabForm({ lab, onClose, readOnly }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isNew = lab === 'new';
  const { register, control, handleSubmit, reset, setError, formState: { errors } } = useForm({ defaultValues: blank });
  useEffect(() => {
    if (!isNew && lab) {
      reset({ code: lab.code, name: lab.name, contact_person: lab.contact_person ?? '', phone: lab.phone ?? '', email: lab.email ?? '', address: lab.address ?? '', is_active: !!lab.is_active });
    } else reset(blank);
  }, [lab, isNew, reset]);
  const save = useMutation({
    mutationFn: (v) => {
      const body = { code: v.code, name: v.name, contact_person: orNull(v.contact_person), phone: orNull(v.phone), email: orNull(v.email), address: orNull(v.address) };
      return isNew ? api('/labs', { method: 'POST', body }) : api(`/labs/${lab.id}`, { method: 'PATCH', body: { ...body, is_active: v.is_active } });
    },
    onSuccess: () => {
      toast.success(t('setup.saved'));
      qc.invalidateQueries({ queryKey: ['labs'] });
      onClose();
    },
    onError: (e) => applyServerErrors(e, setError),
  });
  const req = { required: t('signIn.required') };
  return (
    <FormScreen
      open={!!lab}
      title={isNew ? t('labs.new') : readOnly ? lab?.name : t('labs.edit')}
      onClose={onClose}
      onSubmit={handleSubmit((v) => save.mutate(v))}
      saving={save.isPending}
      readOnly={readOnly}
    >
      <fieldset disabled={readOnly} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
          <Field id="code" label={t('labs.code')} error={errors.code?.message}>
            <Input id="code" className="uppercase" {...register('code', req)} />
          </Field>
          <Field id="name" label={t('labs.name')} error={errors.name?.message}>
            <Input id="name" {...register('name', req)} />
          </Field>
        </div>
        <Field id="contact_person" label={t('labs.contact')} error={errors.contact_person?.message}>
          <Input id="contact_person" {...register('contact_person')} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="phone" label={t('offices.phone')} error={errors.phone?.message}>
            <Input id="phone" type="tel" {...register('phone')} />
          </Field>
          <Field id="email" label={t('offices.email')} error={errors.email?.message}>
            <Input id="email" type="email" {...register('email')} />
          </Field>
        </div>
        <Field id="address" label={t('offices.address')} error={errors.address?.message}>
          <Textarea id="address" rows={2} {...register('address')} />
        </Field>
        {!isNew && (
          <Controller
            name="is_active"
            control={control}
            render={({ field }) => (
              <div className="flex items-center justify-between gap-4 border-t pt-4">
                <label htmlFor="is_active" className="font-medium">
                  {t('setup.active')}
                </label>
                <Switch id="is_active" checked={field.value} onCheckedChange={field.onChange} disabled={readOnly} />
              </div>
            )}
          />
        )}
      </fieldset>
    </FormScreen>
  );
}

export default function Labs() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(ALL);
  const [open, setOpen] = useState(null);
  const manage = can(user, module, 'labs.manage');
  const q = useQuery({
    queryKey: ['labs', 'list', { search, status }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ status, page_size: '200' });
      if (search) p.set('search', search);
      return (await api(`/labs?${p}`, { signal })).data;
    },
    placeholderData: (prev) => prev,
  });
  const columns = [
    { key: 'code', label: t('labs.code'), render: (l) => <span className="font-medium">{l.code}</span> },
    { key: 'name', label: t('labs.name'), title: true, render: (l) => l.name },
    { key: 'contact', label: t('labs.contact'), tablet: false, render: (l) => l.contact_person ?? '—' },
    { key: 'phone', label: t('offices.phone'), render: (l) => l.phone ?? '—' },
    { key: 'status', label: t('setup.status'), render: (l) => <ActiveBadge active={l.is_active} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.labs')}
        subtitle={t('labs.subtitle')}
        action={
          manage && (
            <Button onClick={() => setOpen('new')}>
              <Plus /> {t('labs.new')}
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-3 sm:flex-row">
        <SearchBox value={search} onChange={setSearch} placeholder={t('labs.search')} />
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-full sm:w-48" aria-label={t('setup.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[ALL, 'active', 'inactive'].map((v) => (
              <SelectItem key={v} value={v}>
                {v === ALL ? t('setup.allStatuses') : t(`setup.${v}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Table columns={columns} rows={q.data ?? []} loading={q.isPending} empty={t('labs.empty')} onRowClick={setOpen} rowLabel={(l) => l.name} />
      <LabForm lab={open} readOnly={!manage} onClose={() => setOpen(null)} />
    </div>
  );
}
