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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { applyServerErrors } from '@/lib/form';
import { ActiveBadge, Field, FilterBar, FormScreen, PageHeader, Table } from './common';

// Departments from the Stitch design ("MOD Gold — Departments + new department panel").
// The office is chosen on create and fixed after that.

const ALL = 'all';
const blank = { location_id: '', code: '', name: '', is_active: true };

function useOffices() {
  return useQuery({ queryKey: ['locations', 'all', ''], queryFn: async () => (await api('/locations?status=all')).data });
}

function DepartmentForm({ dept, offices, onClose, readOnly }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isNew = dept === 'new';
  const { register, control, handleSubmit, reset, setError, formState: { errors } } = useForm({ defaultValues: blank });
  useEffect(() => {
    if (!isNew && dept) reset({ location_id: String(dept.location_id), code: dept.code, name: dept.name, is_active: !!dept.is_active });
    else reset(blank);
  }, [dept, isNew, reset]);
  const save = useMutation({
    mutationFn: (v) =>
      isNew
        ? api('/departments', { method: 'POST', body: { location_id: Number(v.location_id), code: v.code, name: v.name } })
        : api(`/departments/${dept.id}`, { method: 'PATCH', body: { code: v.code, name: v.name, is_active: v.is_active } }),
    onSuccess: () => {
      toast.success(t('setup.saved'));
      qc.invalidateQueries({ queryKey: ['departments'] });
      qc.invalidateQueries({ queryKey: ['locations'] });
      onClose();
    },
    onError: (e) => applyServerErrors(e, setError),
  });
  const req = { required: t('signIn.required') };
  return (
    <FormScreen
      open={!!dept}
      title={isNew ? t('departments.new') : readOnly ? dept?.name : t('departments.edit')}
      onClose={onClose}
      onSubmit={handleSubmit((v) => save.mutate(v))}
      saving={save.isPending}
      readOnly={readOnly}
    >
      <fieldset disabled={readOnly} className="space-y-5">
        <Field id="location_id" label={t('departments.office')} error={errors.location_id?.message} hint={isNew ? t('departments.officeFixed') : undefined}>
          <Controller
            name="location_id"
            control={control}
            rules={req}
            render={({ field }) => (
              <Select value={field.value || undefined} onValueChange={field.onChange} disabled={readOnly || !isNew}>
                <SelectTrigger id="location_id" className="w-full" aria-invalid={!!errors.location_id}>
                  <SelectValue placeholder={t('departments.pickOffice')} />
                </SelectTrigger>
                <SelectContent>
                  {offices.map((o) => (
                    <SelectItem key={o.id} value={String(o.id)}>
                      {o.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
          <Field id="code" label={t('departments.code')} error={errors.code?.message}>
            <Input id="code" className="uppercase" {...register('code', req)} />
          </Field>
          <Field id="name" label={t('departments.name')} error={errors.name?.message}>
            <Input id="name" {...register('name', req)} />
          </Field>
        </div>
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

export default function Departments() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const [office, setOffice] = useState(ALL);
  const [open, setOpen] = useState(null);
  const manage = can(user, module, 'setup.manage');
  const offices = useOffices();
  const q = useQuery({
    queryKey: ['departments', office],
    queryFn: async () => (await api(`/departments?status=all${office === ALL ? '' : `&location_id=${office}`}`)).data,
    placeholderData: (p) => p,
  });
  const officeName = (id) => offices.data?.find((o) => o.id === id)?.name ?? '—';
  const columns = [
    { key: 'code', label: t('departments.code'), render: (d) => <span className="font-medium">{d.code}</span> },
    { key: 'name', label: t('departments.name'), title: true, render: (d) => d.name },
    { key: 'office', label: t('departments.office'), render: (d) => d.location?.name ?? officeName(d.location_id) },
    { key: 'users', label: t('offices.users'), className: 'text-right', render: (d) => d.user_count ?? 0 },
    { key: 'status', label: t('setup.status'), render: (d) => <ActiveBadge active={d.is_active} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.departments')}
        action={
          manage && (
            <Button onClick={() => setOpen('new')}>
              <Plus /> {t('departments.new')}
            </Button>
          )
        }
      />
      <FilterBar>
      <Select value={office} onValueChange={setOffice}>
        <SelectTrigger className="w-full sm:w-64" aria-label={t('departments.office')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('shell.allOffices')}</SelectItem>
          {(offices.data ?? []).map((o) => (
            <SelectItem key={o.id} value={String(o.id)}>
              {o.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      </FilterBar>
      <Table columns={columns} rows={q.data ?? []} loading={q.isPending} empty={t('departments.empty')} onRowClick={setOpen} rowLabel={(d) => d.name} />
      <DepartmentForm dept={open} offices={offices.data ?? []} readOnly={!manage} onClose={() => setOpen(null)} />
    </div>
  );
}
