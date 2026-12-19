import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tone } from '@/components/tone';
import { api } from '@/lib/api';
import { dateTime, toLocalInput } from '@/lib/format';
import { Field, FormDialog, Table } from '../setup/common';
import { DateInput } from '@/components/date-input';

// Currency rates of one bullion supplier/customer (B23): the party's own exchange rate for a currency
// (1 unit = X of the base currency) from a date. Without one, the company rate is used. Payments in a
// currency other than the invoice's use these rates. Bullion only.

const RATE_RE = /^\d+(\.\d{1,8})?$/;
const num = (v) => Number(v).toLocaleString(undefined, { maximumFractionDigits: 8 });

function RateDialog({ rate, partyId, base, currencies, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isNew = rate === 'new';
  const [v, setV] = useState(() => ({
    currency_code: isNew ? '' : rate.currency_code,
    rate_to_base: isNew ? '' : String(Number(rate.rate_to_base)),
    effective_at: toLocalInput(isNew ? new Date() : rate.effective_at),
  }));
  const [errors, setErrors] = useState({});
  const [confirm, setConfirm] = useState(false);
  const company = useQuery({
    queryKey: ['party-rates', 'company', v.currency_code],
    queryFn: async () => (await api(`/bullion/party-exchange-rates/lookup?currency_code=${v.currency_code}`)).data,
    enabled: isNew && !!v.currency_code,
  });
  const done = () => {
    qc.invalidateQueries({ queryKey: ['party-rates'] });
    onClose();
  };
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () => {
      const body = { rate_to_base: v.rate_to_base.trim(), effective_at: new Date(v.effective_at).toISOString() };
      return isNew ? api('/bullion/party-exchange-rates', { method: 'POST', body: { ...body, party_id: partyId, currency_code: v.currency_code } }) : api(`/bullion/party-exchange-rates/${rate.id}`, { method: 'PATCH', body });
    },
    onSuccess: () => (toast.success(t('setup.saved')), done()),
    onError: (e) => setErrors({ form: e.fields?.[0]?.message ?? e.message }),
  });
  const remove = useMutation({
    mutationFn: () => api(`/bullion/party-exchange-rates/${rate.id}`, { method: 'DELETE' }),
    onSuccess: () => (toast.success(t('partyRates.deleted')), done()),
  });
  const submit = (e) => {
    e.preventDefault();
    const err = {};
    if (isNew && !v.currency_code) err.currency_code = t('rates.pickCurrency');
    if (!RATE_RE.test(v.rate_to_base.trim()) || Number(v.rate_to_base) <= 0) err.rate_to_base = t('rates.rateRule');
    if (!v.effective_at) err.effective_at = t('signIn.required');
    setErrors(err);
    if (!Object.keys(err).length) save.mutate();
  };
  return (
    <FormDialog
      open
      title={isNew ? t('partyRates.new') : t('partyRates.edit', { code: rate.currency_code })}
      onClose={onClose}
      onSubmit={submit}
      saving={save.isPending}
      extra={
        !isNew &&
        (confirm ? (
          <span className="flex items-center gap-2 text-sm">
            {t('partyRates.sure')}
            <Button type="button" size="sm" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {t('partyRates.yesDelete')}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setConfirm(false)}>
              {t('setup.cancel')}
            </Button>
          </span>
        ) : (
          <Button type="button" variant="ghost" className="text-destructive" onClick={() => setConfirm(true)}>
            <Trash2 /> {t('partyRates.delete')}
          </Button>
        ))
      }
    >
      <Field id="pr_currency" label={t('rates.currency')} error={errors.currency_code}>
        {isNew ? (
          <Select value={v.currency_code || undefined} onValueChange={(x) => setV({ ...v, currency_code: x })} disabled={!currencies.length}>
            <SelectTrigger id="pr_currency" className="w-full" aria-invalid={!!errors.currency_code}>
              <SelectValue placeholder={currencies.length ? t('rates.pickCurrency') : t('rates.noOther')} />
            </SelectTrigger>
            <SelectContent>
              {currencies.map((c) => (
                <SelectItem key={c.code} value={c.code}>
                  {c.code} — {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="py-2 font-medium">{rate.currency_code}</p>
        )}
      </Field>
      <Field
        id="pr_rate"
        label={t('rates.rateToBase')}
        error={errors.rate_to_base}
        hint={isNew && v.currency_code ? (company.data?.rate_to_base ? t('partyRates.companyToday', { rate: num(company.data.rate_to_base), base }) : company.isSuccess ? t('partyRates.noCompanyToday') : undefined) : undefined}
      >
        <div className="flex items-center gap-2">
          <span className="shrink-0 text-sm text-muted-foreground">{t('rates.oneUnit')}</span>
          <Input id="pr_rate" inputMode="decimal" className="tabular-nums" value={v.rate_to_base} aria-invalid={!!errors.rate_to_base} onChange={(e) => setV({ ...v, rate_to_base: e.target.value })} />
          <span className="shrink-0 text-sm text-muted-foreground">{base}</span>
        </div>
      </Field>
      <Field id="pr_at" label={t('partyRates.from')} hint={t('partyRates.fromHint')} error={errors.effective_at}>
        <DateInput time id="pr_at" value={v.effective_at} onChange={(e) => setV({ ...v, effective_at: e.target.value })} />
      </Field>
      {errors.form && (
        <p role="alert" className="text-sm text-destructive">
          {errors.form}
        </p>
      )}
    </FormDialog>
  );
}

export function PartyRates({ partyId, manage }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(null);
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data });
  const q = useQuery({ queryKey: ['party-rates', 'list', partyId], queryFn: async () => (await api(`/bullion/party-exchange-rates?party_id=${partyId}&page_size=200`)).data });
  const base = (currencies.data ?? []).find((c) => c.is_base)?.code ?? '';
  const choices = (currencies.data ?? []).filter((c) => c.is_active && !c.is_base);
  const rows = q.data ?? [];
  // the rate in force per currency: the newest one that has started
  const [now] = useState(() => Date.now());
  const inForce = new Set();
  for (const r of rows) if (new Date(r.effective_at).getTime() <= now && !rows.some((o) => o.currency_code === r.currency_code && new Date(o.effective_at).getTime() <= now && new Date(o.effective_at) > new Date(r.effective_at))) inForce.add(r.id);
  const columns = [
    { key: 'currency', label: t('rates.currency'), title: true, render: (r) => <span className="font-medium">{r.currency_code}</span> },
    { key: 'rate', label: t('partyRates.rate', { base }), className: 'text-right tabular-nums', render: (r) => num(r.rate_to_base) },
    { key: 'from', label: t('partyRates.from'), render: (r) => dateTime(r.effective_at) },
    { key: 'now', label: t('partyRates.state'), render: (r) => (inForce.has(r.id) ? <Tone tone="green">{t('partyRates.inForce')}</Tone> : new Date(r.effective_at).getTime() > now ? <Tone tone="amber">{t('partyRates.upcoming')}</Tone> : <Tone tone="grey">{t('partyRates.older')}</Tone>) },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t('partyRates.intro', { base })}</p>
        {manage && (
          <Button onClick={() => setOpen('new')}>
            <Plus /> {t('partyRates.add')}
          </Button>
        )}
      </div>
      <Table columns={columns} rows={rows} loading={q.isPending} empty={t('partyRates.empty')} onRowClick={manage ? setOpen : undefined} rowLabel={(r) => `${r.currency_code} ${num(r.rate_to_base)}`} />
      {open && <RateDialog rate={open} partyId={partyId} base={base} currencies={choices} onClose={() => setOpen(null)} />}
    </div>
  );
}
