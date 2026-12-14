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
import { ActiveBadge, Field, FormDialog, PageHeader, SearchBox, Table } from '../setup/common';
import { Segmented } from '../rates/chart';

// Jewellery categories from the Stitch design ("MOD Gold — Jewellery categories"). Set up by the
// Inventory Manager and Admin without approval. The tracking type is fixed once the category has
// stock; the API refuses the change and the message shows under the field.

const ALL = 'all';
const PAGE = 50;
const NONE = '__none';
const DEC4 = /^\d+(\.\d{1,4})?$/;
const blank = { code: '', name: '', tracking_type: 'tagged', making_charge_type: '', making_charge_value: '', min_making_charge_value: '', currency_code: '', is_active: true };
// Server rule codes → the field they belong to.
const FIELD_OF = { CODE_EXISTS: 'code', TRACKING_FIXED: 'tracking_type', CHARGE_TYPE: 'making_charge_type', CHARGE_CURRENCY: 'currency_code', MIN_ABOVE_DEFAULT: 'min_making_charge_value' };

const plain = (v) => (v == null ? '' : String(Number(v)));
const orNull = (v) => (v === '' || v == null ? null : v);
const fmt = (v) => (v == null ? '—' : Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 }));

function CategoryForm({ cat, onClose, readOnly }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isNew = cat === 'new';
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data, enabled: !!cat });
  const { register, control, handleSubmit, reset, setError, formState: { errors } } = useForm({ defaultValues: blank });
  useEffect(() => {
    if (!isNew && cat) {
      reset({
        code: cat.code, name: cat.name, tracking_type: cat.tracking_type, making_charge_type: cat.making_charge_type ?? '',
        making_charge_value: plain(cat.making_charge_value), min_making_charge_value: plain(cat.min_making_charge_value),
        currency_code: cat.currency_code ?? '', is_active: !!cat.is_active,
      });
    } else reset(blank);
  }, [cat, isNew, reset]);
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (v) => {
      const body = {
        code: v.code, name: v.name, tracking_type: v.tracking_type, making_charge_type: orNull(v.making_charge_type),
        making_charge_value: orNull(v.making_charge_value), min_making_charge_value: orNull(v.min_making_charge_value),
        currency_code: orNull(v.currency_code),
      };
      return isNew ? api('/jewellery/categories', { method: 'POST', body }) : api(`/jewellery/categories/${cat.id}`, { method: 'PATCH', body: { ...body, is_active: v.is_active } });
    },
    onSuccess: () => {
      toast.success(t('setup.saved'));
      qc.invalidateQueries({ queryKey: ['categories'] });
      onClose();
    },
    onError: (e) => {
      if (FIELD_OF[e.code]) setError(FIELD_OF[e.code], { type: 'server', message: e.message });
      else if (e.fields?.length) applyServerErrors(e, setError);
      else toast.error(e.message);
    },
  });
  const req = { required: t('signIn.required') };
  const hasCharge = (all) => !!(all.making_charge_value || all.min_making_charge_value);
  const rules = {
    type: { validate: (v, all) => !hasCharge(all) || !!v || t('categories.typeNeeded') },
    currency: { validate: (v, all) => !hasCharge(all) || !!v || t('categories.currencyNeeded') },
    min: {
      pattern: { value: DEC4, message: t('agents.max4') },
      validate: (v, all) => !v || !all.making_charge_value || Number(v) <= Number(all.making_charge_value) || t('categories.minAbove'),
    },
  };
  return (
    <FormDialog
      open={!!cat}
      title={isNew ? t('categories.new') : readOnly ? cat?.name : t('categories.edit')}
      onClose={onClose}
      onSubmit={handleSubmit((v) => save.mutate(v))}
      saving={save.isPending}
      readOnly={readOnly}
    >
      <fieldset disabled={readOnly} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
          <Field id="code" label={t('categories.code')} error={errors.code?.message}>
            <Input id="code" className="uppercase" {...register('code', { ...req, pattern: { value: /^[A-Za-z0-9_-]+$/, message: t('categories.codeChars') } })} />
          </Field>
          <Field id="name" label={t('categories.name')} error={errors.name?.message}>
            <Input id="name" {...register('name', req)} />
          </Field>
        </div>
        <Field id="tracking_type" label={t('categories.tracking')} error={errors.tracking_type?.message} hint={t('categories.trackingHint')}>
          <Controller
            name="tracking_type"
            control={control}
            render={({ field }) => (
              <Segmented label={t('categories.tracking')} value={field.value} onChange={field.onChange} options={['tagged', 'weight'].map((v) => ({ value: v, label: t(`categories.track.${v}`) }))} />
            )}
          />
        </Field>
        <Field id="making_charge_type" label={t('categories.chargeType')} error={errors.making_charge_type?.message}>
          <Controller
            name="making_charge_type"
            control={control}
            rules={rules.type}
            render={({ field }) => (
              <Segmented
                label={t('categories.chargeType')}
                value={field.value || NONE}
                onChange={(v) => field.onChange(v === NONE ? '' : v)}
                options={[NONE, 'per_gram', 'per_piece'].map((v) => ({ value: v, label: t(`categories.charge.${v === NONE ? 'none' : v}`) }))}
              />
            )}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="making_charge_value" label={t('categories.default')} error={errors.making_charge_value?.message}>
            <Input id="making_charge_value" inputMode="decimal" placeholder="0.00" {...register('making_charge_value', { pattern: { value: DEC4, message: t('agents.max4') } })} />
          </Field>
          <Field id="min_making_charge_value" label={t('categories.minimum')} error={errors.min_making_charge_value?.message} hint={t('categories.minimumHint')}>
            <Input id="min_making_charge_value" inputMode="decimal" placeholder="0.00" {...register('min_making_charge_value', rules.min)} />
          </Field>
        </div>
        <Field id="currency_code" label={t('agents.currency')} error={errors.currency_code?.message}>
          <Controller
            name="currency_code"
            control={control}
            rules={rules.currency}
            render={({ field }) => {
              const list = (currencies.data ?? []).filter((c) => c.is_active || c.code === field.value);
              if (field.value && !list.some((c) => c.code === field.value)) list.push({ code: field.value });
              return (
                <Select
                  key={currencies.isSuccess ? 'ready' : 'loading'}
                  value={field.value || NONE}
                  onValueChange={(v) => v && field.onChange(v === NONE ? '' : v)}
                  disabled={readOnly || currencies.isPending}
                >
                  <SelectTrigger id="currency_code" className="w-full" aria-invalid={!!errors.currency_code}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    <SelectItem value={NONE}>{t('agents.noCurrency')}</SelectItem>
                    {list.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.name ? `${c.code} — ${c.name}` : c.code}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              );
            }}
          />
        </Field>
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
                  <p className="text-xs text-muted-foreground">{t('categories.activeHint')}</p>
                </div>
                <Switch id="is_active" checked={field.value} onCheckedChange={field.onChange} disabled={readOnly} />
              </div>
            )}
          />
        )}
      </fieldset>
    </FormDialog>
  );
}

export default function Categories() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const [search, setSearch] = useState('');
  const [tracking, setTracking] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const filter = (set) => (v) => (set(v), setPage(1));
  const manage = can(user, module, 'jewellery.category.manage');

  const q = useQuery({
    queryKey: ['categories', 'list', { search, tracking, status, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ status, page: String(page), page_size: String(PAGE) });
      if (search) p.set('search', search);
      if (tracking !== ALL) p.set('tracking_type', tracking);
      return api(`/jewellery/categories?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const rows = q.data?.data ?? [];
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const num = (v) => <span className="tabular-nums">{fmt(v)}</span>;

  const columns = [
    { key: 'code', label: t('categories.code'), render: (c) => <span className="font-medium">{c.code}</span> },
    { key: 'name', label: t('categories.name'), title: true, render: (c) => c.name },
    { key: 'tracking', label: t('categories.trackedBy'), render: (c) => t(`categories.track.${c.tracking_type}`) },
    { key: 'type', label: t('categories.chargeType'), tablet: false, render: (c) => (c.making_charge_type ? t(`categories.charge.${c.making_charge_type}`) : '—') },
    { key: 'default', label: t('categories.default'), className: 'text-right', render: (c) => num(c.making_charge_value) },
    { key: 'min', label: t('categories.minimum'), className: 'text-right', tablet: false, render: (c) => num(c.min_making_charge_value) },
    { key: 'currency', label: t('agents.currency'), render: (c) => c.currency_code ?? '—' },
    { key: 'status', label: t('setup.status'), render: (c) => <ActiveBadge active={c.is_active} /> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.categories')}
        subtitle={t('categories.subtitle')}
        action={
          manage && (
            <Button onClick={() => setOpen('new')}>
              <Plus /> {t('categories.new')}
            </Button>
          )
        }
      />
      <div className="flex flex-col flex-wrap gap-3 sm:flex-row sm:items-center">
        <SearchBox value={search} onChange={filter(setSearch)} placeholder={t('categories.search')} />
        <Segmented label={t('categories.trackedBy')} value={tracking} onChange={filter(setTracking)} options={[ALL, 'tagged', 'weight'].map((v) => ({ value: v, label: v === ALL ? t('categories.allTracking') : t(`categories.track.${v}`) }))} />
        <Select value={status} onValueChange={filter(setStatus)}>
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
      <Table columns={columns} rows={rows} loading={q.isPending} empty={t('categories.empty')} onRowClick={setOpen} rowLabel={(c) => c.name} />
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t('rates.prev')}
          </Button>
          <span className="text-muted-foreground">{t('rates.page', { page, pages })}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t('rates.next')}
          </Button>
        </div>
      )}
      <CategoryForm cat={open} readOnly={!manage} onClose={() => setOpen(null)} />
    </div>
  );
}
