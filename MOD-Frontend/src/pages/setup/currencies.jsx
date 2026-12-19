import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { Controller, useForm } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Landmark, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DateInput } from '@/components/date-input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { applyServerErrors } from '@/lib/form';
import { dateTime, toLocalInput } from '@/lib/format';
import { ActiveBadge, Field, FormScreen, PageHeader, Table } from './common';
import { PRESETS } from './currency-presets';
import { isDivide, outsideRange, rangeText, typedRate } from './rate-mode';

// Currencies & exchange rates from the Stitch design ("MOD Gold — Currencies & exchange rates").
// Rates are typed as "1 unit = X base". View: setup.view; change: setup.manage.

const ALL = 'all';
const PAGE = 50;
const RATE_RE = /^\d+(\.\d{1,8})?$/;
const BLANK = { code: '', name: '', is_active: true, symbol: '', decimals: '2', rate_mode: 'multiply', min_rate: '', max_rate: '' };
const limitRule = (t) => ({ validate: (v) => !v.trim() || (RATE_RE.test(v.trim()) && Number(v) > 0) || t('rates.rateRule') });

function useCurrencies() {
  return useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data });
}

// ---- currencies tab ---------------------------------------------------------------------------

function DeleteDialog({ currency, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const go = useMutation({
    mutationFn: () => api(`/currencies/${currency.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success(t('currencies.deleted', { code: currency.code }));
      qc.invalidateQueries({ queryKey: ['currencies'] });
      onClose(true);
    },
    onError: () => qc.invalidateQueries({ queryKey: ['currencies'] }),
  });
  return (
    <Dialog open={!!currency} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('currencies.deleteTitle', { code: currency?.code })}</DialogTitle>
          <DialogDescription>{t('currencies.deleteText')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose()}>
            {t('setup.cancel')}
          </Button>
          <Button variant="destructive" disabled={go.isPending} onClick={() => go.mutate()}>
            {t('currencies.delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CurrencyForm({ target, readOnly, onClose, onMakeBase, onDelete }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const isNew = target === 'new';
  const { register, control, handleSubmit, reset, setValue, setError, watch, formState: { errors } } = useForm({
    defaultValues: BLANK,
  });
  useEffect(() => {
    if (!isNew && target) {
      reset({
        code: target.code,
        name: target.name,
        is_active: !!target.is_active,
        symbol: target.symbol ?? '',
        decimals: String(target.decimals ?? 2),
        rate_mode: target.rate_mode ?? 'multiply',
        min_rate: target.min_rate ?? '',
        max_rate: target.max_rate ?? '',
      });
    } else reset(BLANK);
  }, [target, isNew, reset]);
  const save = useMutation({
    mutationFn: (v) => {
      const fields = {
        symbol: v.symbol.trim() || null,
        decimals: Number(v.decimals),
        rate_mode: v.rate_mode,
        min_rate: v.min_rate.trim() || null,
        max_rate: v.max_rate.trim() || null,
      };
      return isNew
        ? api('/currencies', { method: 'POST', body: { code: v.code, name: v.name, ...fields } })
        : api(`/currencies/${target.id}`, { method: 'PATCH', body: { name: v.name, is_active: v.is_active, ...fields } });
    },
    onSuccess: () => {
      toast.success(t('setup.saved'));
      qc.invalidateQueries({ queryKey: ['currencies'] });
      onClose();
    },
    onError: (e) => applyServerErrors(e, setError),
  });
  const pick = (code) => {
    const p = PRESETS.find((x) => x.code === code);
    setValue('code', p.code, { shouldValidate: true });
    setValue('name', i18n.resolvedLanguage === 'fr' ? p.fr : p.en, { shouldValidate: true });
  };
  const req = { required: t('signIn.required') };
  return (
    <FormScreen
      open={!!target}
      title={isNew ? t('currencies.new') : readOnly ? `${target?.code} — ${target?.name}` : t('currencies.edit')}
      onClose={onClose}
      onSubmit={handleSubmit((v) => save.mutate(v))}
      saving={save.isPending}
      readOnly={readOnly}
      extra={
        !isNew &&
        !readOnly &&
        !target?.is_base && (
          <div className="flex flex-wrap gap-1">
            {target?.can_delete && (
              <Button type="button" variant="ghost" className="text-destructive" onClick={() => onDelete(target)}>
                <Trash2 /> {t('currencies.delete')}
              </Button>
            )}
            {target?.is_active && (
              <Button type="button" variant="ghost" onClick={() => onMakeBase(target)}>
                <Landmark /> {t('currencies.makeBase')}
              </Button>
            )}
          </div>
        )
      }
    >
      <fieldset disabled={readOnly} className="space-y-5">
        {isNew && (
          <Field id="preset" label={t('currencies.quickPick')} hint={t('currencies.quickPickHint')}>
            <Select onValueChange={pick}>
              <SelectTrigger id="preset" className="w-full">
                <SelectValue placeholder={t('currencies.pickCommon')} />
              </SelectTrigger>
              <SelectContent>
                {PRESETS.map((p) => (
                  <SelectItem key={p.code} value={p.code}>
                    {p.code} — {i18n.resolvedLanguage === 'fr' ? p.fr : p.en}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
          <Field id="code" label={t('currencies.code')} error={errors.code?.message} hint={isNew ? t('currencies.codeFixed') : undefined}>
            <Input
              id="code"
              className="uppercase"
              maxLength={3}
              disabled={!isNew}
              {...register('code', { ...req, pattern: { value: /^[A-Za-z]{3}$/, message: t('currencies.codeRule') } })}
            />
          </Field>
          <Field id="name" label={t('currencies.name')} error={errors.name?.message}>
            <Input id="name" {...register('name', req)} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="symbol" label={t('currencies.symbol')} error={errors.symbol?.message}>
            <Input id="symbol" maxLength={8} {...register('symbol')} />
          </Field>
          <Field id="decimals" label={t('currencies.decimals')} hint={t('currencies.decimalsHint')} error={errors.decimals?.message}>
            <Input id="decimals" inputMode="numeric" className="tabular-nums" {...register('decimals', { validate: (v) => /^[0-6]$/.test(String(v).trim()) || t('currencies.decimalsRule') })} />
          </Field>
        </div>
        <Field id="rate_mode" label={t('currencies.rateMode')} hint={t('currencies.rateModeHint', { code: watch('code') || 'XXX' })}>
          <Controller
            name="rate_mode"
            control={control}
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange} disabled={readOnly}>
                <SelectTrigger id="rate_mode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="multiply">{t('currencies.multiply')}</SelectItem>
                  <SelectItem value="divide">{t('currencies.divide')}</SelectItem>
                </SelectContent>
              </Select>
            )}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="min_rate" label={t('currencies.minRate')} error={errors.min_rate?.message}>
            <Input id="min_rate" inputMode="decimal" className="tabular-nums" {...register('min_rate', limitRule(t))} />
          </Field>
          <Field id="max_rate" label={t('currencies.maxRate')} error={errors.max_rate?.message}>
            <Input
              id="max_rate"
              inputMode="decimal"
              className="tabular-nums"
              {...register('max_rate', {
                validate: (v, all) =>
                  limitRule(t).validate(v) !== true
                    ? limitRule(t).validate(v)
                    : !v.trim() || !all.min_rate.trim() || Number(all.min_rate) <= Number(v) || t('currencies.rangeOrder'),
              })}
            />
          </Field>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">{t('currencies.rangeHint')}</p>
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
                  {target?.is_base && <p className="text-xs text-muted-foreground">{t('currencies.baseAlwaysActive')}</p>}
                  {!target?.is_base && !target?.can_delete && <p className="text-xs text-muted-foreground">{t('currencies.usedHint')}</p>}
                </div>
                <Switch id="is_active" checked={field.value} onCheckedChange={field.onChange} disabled={readOnly || target?.is_base} />
              </div>
            )}
          />
        )}
      </fieldset>
    </FormScreen>
  );
}

function MakeBaseDialog({ currency, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const go = useMutation({
    mutationFn: () => api(`/currencies/${currency.id}/make-base`, { method: 'POST' }),
    onSuccess: () => {
      toast.success(t('currencies.baseChanged', { code: currency.code }));
      qc.invalidateQueries({ queryKey: ['currencies'] });
      onClose(true);
    },
  });
  return (
    <Dialog open={!!currency} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('currencies.makeBaseTitle', { code: currency?.code })}</DialogTitle>
          <DialogDescription>{t('currencies.makeBaseText')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose()}>
            {t('setup.cancel')}
          </Button>
          <Button disabled={go.isPending} onClick={() => go.mutate()}>
            {t('currencies.makeBase')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CurrenciesTab({ manage }) {
  const { t } = useTranslation();
  const q = useCurrencies();
  const [open, setOpen] = useState(null);
  const [baseFor, setBaseFor] = useState(null);
  const [deleteFor, setDeleteFor] = useState(null);
  const columns = [
    { key: 'code', label: t('currencies.code'), render: (c) => <span className="font-medium">{c.code}</span> },
    { key: 'name', label: t('currencies.name'), title: true, render: (c) => c.name },
    { key: 'symbol', label: t('currencies.symbol'), render: (c) => c.symbol || '—' },
    { key: 'mode', label: t('currencies.rateMode'), render: (c) => t(isDivide(c) ? 'currencies.divide' : 'currencies.multiply') },
    { key: 'range', label: t('currencies.range'), className: 'tabular-nums', render: (c) => rangeText(c, t) ?? '—' },
    {
      key: 'base',
      label: t('currencies.base'),
      render: (c) => (c.is_base ? <Badge className="bg-primary/15 text-primary border-transparent">{t('currencies.baseBadge')}</Badge> : null),
    },
    { key: 'status', label: t('setup.status'), render: (c) => <ActiveBadge active={c.is_active} /> },
  ];
  return (
    <div className="space-y-4">
      {manage && (
        <div className="flex justify-end">
          <Button onClick={() => setOpen('new')}>
            <Plus /> {t('currencies.new')}
          </Button>
        </div>
      )}
      <Table
        columns={columns}
        rows={q.data ?? []}
        loading={q.isPending}
        empty={t('currencies.empty')}
        onRowClick={setOpen}
        rowLabel={(c) => `${c.code} ${c.name}`}
      />
      <CurrencyForm target={open} readOnly={!manage} onClose={() => setOpen(null)} onMakeBase={setBaseFor} onDelete={setDeleteFor} />
      <MakeBaseDialog currency={baseFor} onClose={(done) => (setBaseFor(null), done && setOpen(null))} />
      <DeleteDialog currency={deleteFor} onClose={(done) => (setDeleteFor(null), done && setOpen(null))} />
    </div>
  );
}

// ---- exchange rates tab -----------------------------------------------------------------------

/** "1 USD = [rate] AED" for multiply, "1 AED = [rate] FCF" for divide. */
function RateLabel({ currency, base }) {
  const { t } = useTranslation();
  if (isDivide(currency)) return <span className="shrink-0 text-sm text-muted-foreground">{t('rates.oneBase', { code: base.code })}</span>;
  return <span className="shrink-0 text-sm text-muted-foreground">{currency ? `1 ${currency.code} =` : t('rates.oneUnit')}</span>;
}
const unitOf = (currency, base) => (isDivide(currency) ? currency.code : base?.code);

function NewRate({ base, choices }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const blank = () => ({ currency_code: '', rate_to_base: '', effective_at: toLocalInput() });
  const { register, control, handleSubmit, reset, setError, watch, formState: { errors } } = useForm({ defaultValues: blank() });
  const currency = choices.find((c) => c.code === watch('currency_code'));
  const typed = watch('rate_to_base');
  const waits = outsideRange(currency, typed);
  const save = useMutation({
    mutationFn: ({ rate_to_base, ...v }) =>
      api('/exchange-rates', {
        method: 'POST',
        body: { ...v, [isDivide(currency) ? 'typed_rate' : 'rate_to_base']: rate_to_base, effective_at: new Date(v.effective_at).toISOString() },
      }),
    onSuccess: (res) => {
      toast.success(res?.data?.approval_status === 'pending' ? t('rates.savedWaiting') : t('setup.saved'));
      qc.invalidateQueries({ queryKey: ['exchange-rates'] });
      reset(blank());
    },
    onError: (e) => applyServerErrors(e, setError),
  });
  const req = { required: t('signIn.required') };
  return (
    <form noValidate onSubmit={handleSubmit((v) => save.mutate(v))} className="space-y-4 rounded-lg border bg-card p-5 shadow-sm">
      <h2 className="text-lg font-semibold">{t('rates.new')}</h2>
      <div className="grid gap-4 md:grid-cols-[1fr_1.4fr_1fr_auto] md:items-start">
        <Field id="rate_currency" label={t('rates.currency')} error={errors.currency_code?.message}>
          <Controller
            name="currency_code"
            control={control}
            rules={req}
            render={({ field }) => (
              <Select value={field.value || undefined} onValueChange={field.onChange} disabled={!choices.length}>
                <SelectTrigger id="rate_currency" className="w-full" aria-invalid={!!errors.currency_code}>
                  <SelectValue placeholder={choices.length ? t('rates.pickCurrency') : t('rates.noOther')} />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((c) => (
                    <SelectItem key={c.code} value={c.code}>
                      {c.code} — {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </Field>
        <Field
          id="rate_to_base"
          label={t('rates.rateToBase')}
          error={errors.rate_to_base?.message}
          hint={waits ? t('rates.outOfRange', { range: rangeText(currency, t) }) : currency && rangeText(currency, t) ? t('rates.allowed', { range: rangeText(currency, t) }) : undefined}
        >
          <div className="flex items-center gap-2">
            <RateLabel currency={currency} base={base} />
            <Input
              id="rate_to_base"
              inputMode="decimal"
              className="tabular-nums"
              {...register('rate_to_base', {
                ...req,
                validate: (v) => (RATE_RE.test(v.trim()) && Number(v) > 0) || t('rates.rateRule'),
              })}
            />
            <span className="shrink-0 text-sm font-medium">{unitOf(currency, base)}</span>
          </div>
        </Field>
        <Field id="effective_at" label={t('rates.effectiveAt')} error={errors.effective_at?.message}>
          <Controller name="effective_at" control={control} rules={req} render={({ field }) => <DateInput time id="effective_at" value={field.value} onChange={field.onChange} />} />
        </Field>
        <Button type="submit" className="md:mt-[1.375rem]" disabled={save.isPending || !choices.length}>
          {t('setup.save')}
        </Button>
      </div>
    </form>
  );
}

function RateForm({ rate, base, names, currency, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { register, control, handleSubmit, reset, setError, formState: { errors } } = useForm();
  useEffect(() => {
    if (rate) reset({ rate_to_base: typedRate(currency, rate.rate_to_base), effective_at: toLocalInput(rate.effective_at) });
  }, [rate, currency, reset]);
  const done = (msg) => {
    toast.success(msg);
    qc.invalidateQueries({ queryKey: ['exchange-rates'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: (v) =>
      api(`/exchange-rates/${rate.id}`, {
        method: 'PATCH',
        body: { [isDivide(currency) ? 'typed_rate' : 'rate_to_base']: v.rate_to_base, effective_at: new Date(v.effective_at).toISOString() },
      }),
    onSuccess: () => done(t('setup.saved')),
    onError: (e) => applyServerErrors(e, setError),
  });
  const del = useMutation({
    mutationFn: () => api(`/exchange-rates/${rate.id}`, { method: 'DELETE' }),
    onSuccess: () => done(t('rates.deleted')),
  });
  const req = { required: t('signIn.required') };
  return (
    <FormScreen
      open={!!rate}
      title={t('rates.edit')}
      description={rate ? `${rate.currency_code} — ${names[rate.currency_code] ?? ''}` : undefined}
      onClose={onClose}
      onSubmit={handleSubmit((v) => save.mutate(v))}
      saving={save.isPending}
      extra={
        <Button type="button" variant="ghost" className="text-destructive" disabled={del.isPending} onClick={() => del.mutate()}>
          <Trash2 /> {t('rates.delete')}
        </Button>
      }
    >
      <p className="text-sm text-muted-foreground">{t('rates.usedHint')}</p>
      <Field id="edit_rate" label={t('rates.rateToBase')} error={errors.rate_to_base?.message}>
        <div className="flex items-center gap-2">
          <RateLabel currency={currency} base={base} />
          <Input
            id="edit_rate"
            inputMode="decimal"
            className="tabular-nums"
            {...register('rate_to_base', { ...req, validate: (v) => (RATE_RE.test(String(v).trim()) && Number(v) > 0) || t('rates.rateRule') })}
          />
          <span className="shrink-0 text-sm font-medium">{unitOf(currency, base)}</span>
        </div>
      </Field>
      <Field id="edit_effective_at" label={t('rates.effectiveAt')} error={errors.effective_at?.message}>
        <Controller name="effective_at" control={control} rules={req} render={({ field }) => <DateInput time id="edit_effective_at" value={field.value} onChange={field.onChange} />} />
      </Field>
    </FormScreen>
  );
}

function RatesTab({ manage }) {
  const { t } = useTranslation();
  const currencies = useCurrencies();
  const [filter, setFilter] = useState(ALL);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const list = currencies.data ?? [];
  const base = list.find((c) => c.is_base);
  const names = Object.fromEntries(list.map((c) => [c.code, c.name]));
  const byCode = Object.fromEntries(list.map((c) => [c.code, c]));
  const choices = list.filter((c) => c.is_active && !c.is_base);
  const q = useQuery({
    queryKey: ['exchange-rates', filter, page],
    queryFn: async () => {
      const p = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
      if (filter !== ALL) p.set('currency_code', filter);
      return api(`/exchange-rates?${p}`);
    },
    placeholderData: (p) => p,
    enabled: !!base,
  });
  if (currencies.isPending) return null;
  if (!base) return <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">{t('rates.noBase')}</p>;

  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const columns = [
    { key: 'currency', label: t('rates.currency'), render: (r) => <span className="font-medium">{`${r.currency_code} — ${names[r.currency_code] ?? ''}`}</span> },
    {
      key: 'rate',
      label: t('rates.rateToBase'),
      className: 'tabular-nums',
      render: (r) => {
        const c = byCode[r.currency_code];
        return isDivide(c) ? `1 ${base.code} = ${typedRate(c, r.rate_to_base)} ${c.code}` : `${r.rate_to_base} ${base.code}`;
      },
    },
    {
      key: 'approval',
      label: t('setup.status'),
      render: (r) =>
        r.approval_status === 'pending' ? (
          <Badge className="border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-400">{t('rates.waiting')}</Badge>
        ) : r.approval_status === 'rejected' ? (
          <Badge className="border-transparent bg-destructive/15 text-destructive">{t('rates.rejected')}</Badge>
        ) : null,
    },
    { key: 'at', label: t('rates.effectiveAt'), className: 'tabular-nums', render: (r) => dateTime(r.effective_at) },
    { key: 'by', label: t('rates.enteredBy'), render: (r) => (r.created_by ? `${r.created_by.first_name} ${r.created_by.last_name}` : '—') },
  ];
  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        {manage ? <NewRate base={base} choices={choices} /> : <div className="hidden lg:block" />}
        <section className="space-y-2 rounded-lg border bg-card p-5 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{t('rates.baseTitle', { code: base.code })}</h2>
            <Badge className="border-transparent bg-primary/15 text-primary">{t('currencies.baseBadge')}</Badge>
          </div>
          <p className="text-sm text-muted-foreground">{t('rates.baseText', { code: base.code })}</p>
        </section>
      </div>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{t('rates.history')}</h2>
          <Select value={filter} onValueChange={(v) => (setFilter(v), setPage(1))}>
            <SelectTrigger className="w-full sm:w-56" aria-label={t('rates.filter')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('rates.allCurrencies')}</SelectItem>
              {list
                .filter((c) => !c.is_base)
                .map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    {c.code} — {c.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <Table
          columns={columns}
          rows={q.data?.data ?? []}
          loading={q.isPending}
          empty={t('rates.empty')}
          onRowClick={manage ? (r) => r.approval_status !== 'pending' && setOpen(r) : undefined}
          rowLabel={(r) => `${r.currency_code} ${dateTime(r.effective_at)}`}
        />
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
      </section>
      <RateForm rate={open} base={base} names={names} currency={open ? byCode[open.currency_code] : null} onClose={() => setOpen(null)} />
    </div>
  );
}

export default function Currencies() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const manage = can(user, module, 'setup.manage');
  return (
    <div className="space-y-6">
      <PageHeader title={t('nav.currencies')} />
      <Tabs defaultValue="currencies">
        <TabsList>
          <TabsTrigger value="currencies">{t('currencies.tab')}</TabsTrigger>
          <TabsTrigger value="rates">{t('rates.tab')}</TabsTrigger>
        </TabsList>
        <TabsContent value="currencies" className="pt-4">
          <CurrenciesTab manage={manage} />
        </TabsContent>
        <TabsContent value="rates" className="pt-4">
          <RatesTab manage={manage} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
