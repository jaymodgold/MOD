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
import { grams } from '@/lib/format';
import { ActiveBadge, Field, FormDialog, PageHeader, SearchBox, Table } from './common';

// Weight types (B21): a list of names with their weight in grams ("1 oz" = 31.1035 g). Kept by the
// Inventory Manager and Admin without approval; everyone signed in can see it. Short form, so a
// pop-up as in Departments.

const ALL = 'all';
const blank = { name: '', weight_g: '', is_ounce: false, is_active: true };
const GRAMS = /^\d+(\.\d{1,4})?$/;

function WeightForm({ item, onClose, readOnly }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isNew = item === 'new';
  const { register, control, handleSubmit, reset, setError, formState: { errors } } = useForm({ defaultValues: blank });
  useEffect(() => {
    if (!isNew && item) reset({ name: item.name, weight_g: String(item.weight_g), is_ounce: !!item.is_ounce, is_active: !!item.is_active });
    else reset(blank);
  }, [item, isNew, reset]);
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (v) => {
      const body = { name: v.name.trim(), weight_g: v.weight_g.trim(), is_ounce: v.is_ounce };
      return isNew ? api('/weight-types', { method: 'POST', body }) : api(`/weight-types/${item.id}`, { method: 'PATCH', body: { ...body, is_active: v.is_active } });
    },
    onSuccess: () => {
      toast.success(t('setup.saved'));
      qc.invalidateQueries({ queryKey: ['weight-types'] });
      onClose();
    },
    onError: (e) => (e.code === 'NAME_EXISTS' ? setError('name', { message: e.message }) : applyServerErrors(e, setError)),
  });
  const req = { required: t('signIn.required') };
  return (
    <FormDialog
      open={!!item}
      title={isNew ? t('weightTypes.new') : readOnly ? item?.name : t('weightTypes.edit')}
      onClose={onClose}
      onSubmit={handleSubmit((v) => save.mutate(v))}
      saving={save.isPending}
      readOnly={readOnly}
    >
      <fieldset disabled={readOnly} className="space-y-5">
        <Field id="wt_name" label={t('weightTypes.name')} hint={t('weightTypes.nameHint')} error={errors.name?.message}>
          <Input id="wt_name" {...register('name', req)} />
        </Field>
        <Field id="wt_weight" label={t('weightTypes.weight')} error={errors.weight_g?.message}>
          <Input id="wt_weight" inputMode="decimal" className="tabular-nums" {...register('weight_g', { ...req, validate: (v) => (GRAMS.test(v.trim()) && Number(v) > 0) || t('weightTypes.badWeight') })} />
        </Field>
        <Controller
          name="is_ounce"
          control={control}
          render={({ field }) => (
            <div className="flex items-start justify-between gap-4 border-t pt-4">
              <div>
                <label htmlFor="is_ounce" className="font-medium">
                  {t('weightTypes.ounce')}
                </label>
                <p className="mt-1 text-sm text-muted-foreground">{t('weightTypes.ounceHint')}</p>
              </div>
              <Switch id="is_ounce" checked={field.value} onCheckedChange={field.onChange} disabled={readOnly} />
            </div>
          )}
        />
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
    </FormDialog>
  );
}

export default function WeightTypes() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(ALL);
  const [open, setOpen] = useState(null);
  const manage = can(user, module, 'weight_types.manage');
  const q = useQuery({
    queryKey: ['weight-types', 'list', { search, status }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ status, page_size: '200' });
      if (search) p.set('search', search);
      return (await api(`/weight-types?${p}`, { signal })).data;
    },
    placeholderData: (prev) => prev,
  });
  const columns = [
    { key: 'name', label: t('weightTypes.name'), title: true, render: (w) => (
        <span className="font-medium">
          {w.name}
          {w.is_ounce && <span className="ml-2 rounded-full border px-2 py-0.5 text-xs font-normal text-muted-foreground">{t('weightTypes.ounceBadge')}</span>}
        </span>
      ) },
    { key: 'weight', label: t('weightTypes.weight'), className: 'text-right tabular-nums', render: (w) => grams(w.weight_g, 4) },
    { key: 'status', label: t('setup.status'), render: (w) => <ActiveBadge active={w.is_active} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.weight-types')}
        subtitle={t('weightTypes.subtitle')}
        action={
          manage && (
            <Button onClick={() => setOpen('new')}>
              <Plus /> {t('weightTypes.new')}
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-3 sm:flex-row">
        <SearchBox value={search} onChange={setSearch} placeholder={t('weightTypes.search')} />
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
      <Table columns={columns} rows={q.data ?? []} loading={q.isPending} empty={t('weightTypes.empty')} onRowClick={setOpen} rowLabel={(w) => w.name} />
      <WeightForm item={open} readOnly={!manage} onClose={() => setOpen(null)} />
    </div>
  );
}
