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
import { ActiveBadge, Field, FormDialog, PageHeader, SearchBox, Table } from './common';

// Delivery parties (B16, from the ledger): who carries a delivery ("Delivered by") and who
// receives it ("Delivered to"). Kept by stock managers; same list + pop-up as Laboratories.

const ALL = 'all';
const KINDS = ['carrier', 'recipient', 'both'];
const blank = { name: '', kind: 'carrier', phone: '', remarks: '', is_active: true };
const orNull = (v) => (v === '' || v == null ? null : v);

function PartyForm({ party, onClose, readOnly }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isNew = party === 'new';
  const { register, control, handleSubmit, reset, setError, formState: { errors } } = useForm({ defaultValues: blank });
  useEffect(() => {
    if (!isNew && party) reset({ name: party.name, kind: party.kind, phone: party.phone ?? '', remarks: party.remarks ?? '', is_active: !!party.is_active });
    else reset(blank);
  }, [party, isNew, reset]);
  const save = useMutation({
    mutationFn: (v) => {
      const body = { name: v.name, kind: v.kind, phone: orNull(v.phone), remarks: orNull(v.remarks) };
      return isNew ? api('/delivery-parties', { method: 'POST', body }) : api(`/delivery-parties/${party.id}`, { method: 'PATCH', body: { ...body, is_active: v.is_active } });
    },
    onSuccess: () => {
      toast.success(t('setup.saved'));
      qc.invalidateQueries({ queryKey: ['delivery-parties'] });
      onClose();
    },
    onError: (e) => applyServerErrors(e, setError),
  });
  return (
    <FormDialog open={!!party} title={isNew ? t('dparties.new') : readOnly ? party?.name : t('dparties.edit')} onClose={onClose} onSubmit={handleSubmit((v) => save.mutate(v))} saving={save.isPending} readOnly={readOnly}>
      <fieldset disabled={readOnly} className="space-y-5">
        <Field id="name" label={t('dparties.name')} error={errors.name?.message}>
          <Input id="name" {...register('name', { required: t('signIn.required') })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="kind" label={t('dparties.kind')} error={errors.kind?.message}>
            <Controller
              name="kind"
              control={control}
              render={({ field }) => (
                <Select value={field.value} onValueChange={(v) => v && field.onChange(v)} disabled={readOnly}>
                  <SelectTrigger id="kind" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {KINDS.map((k) => (
                      <SelectItem key={k} value={k}>
                        {t(`dparties.kinds.${k}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          </Field>
          <Field id="phone" label={t('offices.phone')} error={errors.phone?.message}>
            <Input id="phone" type="tel" {...register('phone')} />
          </Field>
        </div>
        <Field id="remarks" label={t('reception.remarks')} error={errors.remarks?.message}>
          <Textarea id="remarks" rows={2} {...register('remarks')} />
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
    </FormDialog>
  );
}

export default function DeliveryParties() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(ALL);
  const [open, setOpen] = useState(null);
  const manage = can(user, module, 'bullion.stock.manage');
  const q = useQuery({
    queryKey: ['delivery-parties', 'list', { search, status }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ status, page_size: '200' });
      if (search) p.set('search', search);
      return (await api(`/delivery-parties?${p}`, { signal })).data;
    },
    placeholderData: (prev) => prev,
  });
  const columns = [
    { key: 'name', label: t('dparties.name'), title: true, render: (p) => <span className="font-medium">{p.name}</span> },
    { key: 'kind', label: t('dparties.kind'), render: (p) => t(`dparties.kinds.${p.kind}`) },
    { key: 'phone', label: t('offices.phone'), render: (p) => p.phone ?? '—' },
    { key: 'status', label: t('setup.status'), render: (p) => <ActiveBadge active={p.is_active} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.delivery-parties')}
        subtitle={t('dparties.subtitle')}
        action={
          manage && (
            <Button onClick={() => setOpen('new')}>
              <Plus /> {t('dparties.new')}
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-3 sm:flex-row">
        <SearchBox value={search} onChange={setSearch} placeholder={t('dparties.search')} />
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
      <Table columns={columns} rows={q.data ?? []} loading={q.isPending} empty={t('dparties.empty')} onRowClick={setOpen} rowLabel={(p) => p.name} />
      <PartyForm party={open} readOnly={!manage} onClose={() => setOpen(null)} />
    </div>
  );
}
