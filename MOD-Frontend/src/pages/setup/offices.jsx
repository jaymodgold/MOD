import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { Skeleton } from '@/components/ui/skeleton';
import { Controller, useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { applyServerErrors } from '@/lib/form';
import { ActiveBadge, Field, FilterBar, FormScreen, PageHeader, SearchBox, Table } from './common';

// Offices from the Stitch design ("MOD Gold — Offices"). Add/edit is a full page
// (/<module>/offices/new, /<module>/offices/:id).
// View: setup.view; change: setup.manage.

const NONE = 'none';
const blank = { code: '', name: '', address: '', city: '', country: '', phone: '', email: '', manager_id: NONE, currency_code: '', bullion_inventory_only: false, is_active: true };

function OfficeForm({ office, onClose, readOnly, open }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const qc = useQueryClient();
  const isNew = office === 'new';
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data });
  const people = useQuery({
    queryKey: ['users', 'active'],
    queryFn: async () => (await api('/users?status=active')).data,
    enabled: can(user, module, 'users.manage'),
  });
  const { register, control, handleSubmit, reset, setError, formState: { errors } } = useForm({ defaultValues: blank });
  useEffect(() => {
    if (!isNew && office) {
      reset({
        ...blank,
        ...Object.fromEntries(Object.entries(office).map(([k, v]) => [k, v ?? ''])),
        manager_id: office.manager?.id ? String(office.manager.id) : NONE,
        bullion_inventory_only: !!office.bullion_inventory_only,
        is_active: !!office.is_active,
      });
    } else reset(blank);
  }, [office, isNew, reset]);

  const save = useMutation({
    mutationFn: (body) => (isNew ? api('/locations', { method: 'POST', body }) : api(`/locations/${office.id}`, { method: 'PATCH', body })),
    onSuccess: () => {
      toast.success(t('setup.saved'));
      qc.invalidateQueries({ queryKey: ['locations'] });
      onClose();
    },
    onError: (e) => applyServerErrors(e, setError),
  });
  const submit = handleSubmit((v) => {
    const body = {
      code: v.code, name: v.name, address: v.address, city: v.city, country: v.country, phone: v.phone, email: v.email,
      manager_id: v.manager_id === NONE ? null : Number(v.manager_id),
      currency_code: v.currency_code, bullion_inventory_only: v.bullion_inventory_only,
      ...(!isNew && { is_active: v.is_active }),
    };
    save.mutate(body);
  });
  const req = { required: t('signIn.required') };
  const noCurrencies = currencies.data && currencies.data.length === 0;

  return (
    <FormScreen
      open={open}
      title={isNew ? t('offices.new') : readOnly ? office?.name : t('offices.edit')}
      onClose={onClose}
      onSubmit={submit}
      saving={save.isPending}
      readOnly={readOnly}
    >
      <fieldset disabled={readOnly} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
          <Field id="code" label={t('offices.code')} error={errors.code?.message}>
            <Input id="code" className="uppercase" {...register('code', req)} />
          </Field>
          <Field id="name" label={t('offices.name')} error={errors.name?.message}>
            <Input id="name" {...register('name', req)} />
          </Field>
        </div>
        <Field id="address" label={t('offices.address')} error={errors.address?.message}>
          <Input id="address" {...register('address')} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="city" label={t('offices.city')}>
            <Input id="city" {...register('city')} />
          </Field>
          <Field id="country" label={t('offices.country')}>
            <Input id="country" {...register('country')} />
          </Field>
          <Field id="phone" label={t('offices.phone')}>
            <Input id="phone" type="tel" {...register('phone')} />
          </Field>
          <Field id="email" label={t('offices.email')} error={errors.email?.message}>
            <Input id="email" type="email" {...register('email')} />
          </Field>
          <Field id="manager_id" label={t('offices.manager')}>
            <Controller
              name="manager_id"
              control={control}
              render={({ field }) => (
                <Select value={field.value} onValueChange={field.onChange} disabled={readOnly || !people.data}>
                  <SelectTrigger id="manager_id" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>{t('offices.noManager')}</SelectItem>
                    {office?.manager && !people.data && <SelectItem value={String(office.manager.id)}>{`${office.manager.first_name} ${office.manager.last_name}`}</SelectItem>}
                    {(people.data ?? []).map((u) => (
                      <SelectItem key={u.id} value={String(u.id)}>{`${u.first_name} ${u.last_name}`}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </Field>
          <Field
            id="currency_code"
            label={t('offices.currency')}
            error={errors.currency_code?.message}
            hint={noCurrencies ? t('offices.noCurrencies') : undefined}
          >
            <Controller
              name="currency_code"
              control={control}
              rules={req}
              render={({ field }) => (
                <Select value={field.value || undefined} onValueChange={field.onChange} disabled={readOnly || noCurrencies}>
                  <SelectTrigger id="currency_code" className="w-full" aria-invalid={!!errors.currency_code}>
                    <SelectValue placeholder={t('offices.pickCurrency')} />
                  </SelectTrigger>
                  <SelectContent>
                    {(currencies.data ?? []).map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.code} — {c.name}
                      </SelectItem>
                    ))}
                    {field.value && !(currencies.data ?? []).some((c) => c.code === field.value) && <SelectItem value={field.value}>{field.value}</SelectItem>}
                  </SelectContent>
                </Select>
              )}
            />
          </Field>
        </div>
        <div className="space-y-4 border-t pt-4">
          <Controller
            name="bullion_inventory_only"
            control={control}
            render={({ field }) => (
              <div className="flex items-start justify-between gap-4">
                <div>
                  <label htmlFor="bullion_inventory_only" className="font-medium">
                    {t('offices.inventoryOnly')}
                  </label>
                  <p className="text-xs text-muted-foreground">{t('offices.inventoryOnlyHint')}</p>
                </div>
                <Switch id="bullion_inventory_only" checked={field.value} onCheckedChange={field.onChange} disabled={readOnly} />
              </div>
            )}
          />
          {!isNew && (
            <Controller
              name="is_active"
              control={control}
              render={({ field }) => (
                <div className="flex items-center justify-between gap-4">
                  <label htmlFor="is_active" className="font-medium">
                    {t('setup.active')}
                  </label>
                  <Switch id="is_active" checked={field.value} onCheckedChange={field.onChange} disabled={readOnly} />
                </div>
              )}
            />
          )}
        </div>
      </fieldset>
    </FormScreen>
  );
}

export default function Offices() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module, id } = useParams();
  // The side panel stays mounted while it closes, so it can slide out.
  const last = useRef(id);
  if (id) last.current = id;
  const [search, setSearch] = useState('');
  const navigate = useNavigate();
  const manage = can(user, module, 'setup.manage');
  const q = useQuery({
    queryKey: ['locations', 'all', search],
    queryFn: async ({ signal }) => (await api(`/locations?status=all${search ? `&search=${encodeURIComponent(search)}` : ''}`, { signal })).data,
    placeholderData: (p) => p,
  });
  const columns = [
    { key: 'code', label: t('offices.code'), render: (o) => <span className="font-medium">{o.code}</span> },
    { key: 'name', label: t('offices.name'), title: true, render: (o) => o.name },
    { key: 'city', label: t('offices.city'), render: (o) => o.city ?? '—' },
    { key: 'country', label: t('offices.country'), tablet: false, render: (o) => o.country ?? '—' },
    { key: 'manager', label: t('offices.manager'), tablet: false, render: (o) => (o.manager ? `${o.manager.first_name} ${o.manager.last_name}` : '—') },
    { key: 'currency', label: t('offices.currency'), render: (o) => o.currency_code },
    {
      key: 'invonly',
      label: t('offices.inventoryOnlyCol'),
      tablet: false,
      render: (o) => (
        <Badge variant="outline" className={o.bullion_inventory_only ? 'border-transparent bg-warning-soft text-warning' : 'border-transparent bg-muted text-muted-foreground'}>
          {o.bullion_inventory_only ? t('offices.yes') : t('offices.no')}
        </Badge>
      ),
    },
    { key: 'status', label: t('setup.status'), render: (o) => <ActiveBadge active={o.is_active} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.offices')}
        subtitle={t('offices.subtitle')}
        action={
          manage && (
            <Button onClick={() => navigate(`/${module}/offices/new`)}>
              <Plus /> {t('offices.new')}
            </Button>
          )
        }
      />
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={search} onChange={setSearch} placeholder={t('offices.search')} />
      </FilterBar>
      <Table columns={columns} rows={q.data ?? []} loading={q.isPending} empty={t('offices.empty')} onRowClick={(o) => navigate(`/${module}/offices/${o.id}`)} rowLabel={(o) => o.name} />
      {last.current && <OfficePanel key={last.current} id={last.current} open={!!id} />}
    </div>
  );
}

/** /<module>/offices/new and /<module>/offices/:id */
function OfficePanel({ id, open }) {
  const { user } = useAuth();
  const { module } = useParams();
  const navigate = useNavigate();
  const isNew = id === 'new';
  const q = useQuery({ queryKey: ['locations', 'one', id], queryFn: async () => (await api(`/locations/${id}`)).data, enabled: !isNew });
  const manage = can(user, module, 'setup.manage');
  if ((!isNew && q.isPending) || (isNew && !manage)) return null;
  return <OfficeForm open={open} office={isNew ? 'new' : q.data} readOnly={!manage} onClose={() => navigate(`/${module}/offices`)} />;
}
