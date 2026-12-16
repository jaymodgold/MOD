import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { Field, FormScreen } from '../setup/common';
import { Segmented } from '../rates/chart';
import { TYPES } from './book';

// New / edit a bullion cash, bank or mobile money account (pop-up). Type, office and currency are
// fixed once saved; name, bank details, opening balance and active can change.

const OFFICE_CURRENCY = '__office';
const MONEY = /^-?\d+(\.\d{1,2})?$/;


function Pick({ id, value, onChange, options, placeholder, disabled }) {
  return (
    <Select value={value || undefined} onValueChange={(v) => v && onChange(v)} disabled={disabled}>
      <SelectTrigger id={id} className="w-full">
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
  );
}

export function AccountDialog({ account, onClose, onSaved }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const isNew = !account;
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const [v, setV] = useState(() => ({
    account_type: account?.account_type ?? 'cash',
    location_id: account ? String(account.location.id) : '',
    currency_code: account?.currency_code ?? OFFICE_CURRENCY,
    name: account?.name ?? '',
    bank_name: account?.bank_name ?? '',
    account_no: account?.account_no ?? '',
    opening_balance: account?.opening_balance != null ? String(Number(account.opening_balance)) : '',
    is_active: account?.is_active ?? true,
  }));
  const [errors, setErrors] = useState({});
  const set = (k) => (x) => setV((o) => ({ ...o, [k]: x?.target ? x.target.value : x }));
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: isNew && allOffices });
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data, enabled: isNew });
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => (isNew ? api('/bullion/accounts', { method: 'POST', body }) : api(`/bullion/accounts/${account.id}`, { method: 'PATCH', body })),
    onSuccess: (res) => {
      toast.success(isNew ? t('cash.created', { code: res.data.account_code }) : t('cash.saved'));
      qc.invalidateQueries({ queryKey: ['cash'] });
      qc.invalidateQueries({ queryKey: ['payments', 'accounts'] });
      onSaved?.(res.data);
      onClose();
    },
    onError: (e) => {
      const fe = {};
      for (const f of e.fields ?? []) fe[String(f.path).split('.')[0]] = f.message;
      setErrors(fe);
      toast.error(e.message);
    },
  });
  const submit = (e) => {
    e.preventDefault();
    const fe = {};
    if (!v.name.trim()) fe.name = t('signIn.required');
    if (isNew && allOffices && !v.location_id) fe.location_id = t('signIn.required');
    if (v.opening_balance && !MONEY.test(v.opening_balance)) fe.opening_balance = t('cash.badAmount');
    setErrors(fe);
    if (Object.keys(fe).length) return;
    const bank = v.account_type === 'cash' ? {} : { bank_name: v.bank_name || null, account_no: v.account_no || null };
    const common = { name: v.name.trim(), ...bank, opening_balance: v.opening_balance || null };
    save.mutate(
      isNew
        ? { account_type: v.account_type, ...(allOffices && { location_id: Number(v.location_id) }), ...(v.currency_code !== OFFICE_CURRENCY && { currency_code: v.currency_code }), ...common }
        : { ...common, is_active: v.is_active },
    );
  };
  return (
    <FormScreen open title={isNew ? t('cash.new') : t('cash.edit', { name: account.name })} description={isNew ? t('cash.fixedText') : account.account_code} onClose={onClose} saving={save.isPending} saveLabel={t('setup.save')} onSubmit={submit}>
      <Field id="ac_type" label={t('cash.type')}>
        <Segmented label={t('cash.type')} value={v.account_type} onChange={isNew ? set('account_type') : () => {}} options={TYPES.map((x) => ({ value: x, label: t(`cash.types.${x}`) }))} />
      </Field>
      {isNew && allOffices && (
        <Field id="ac_office" label={t('reception.office')} error={errors.location_id}>
          <Pick id="ac_office" value={v.location_id} onChange={set('location_id')} options={(offices.data ?? []).map((o) => ({ value: String(o.id), label: `${o.name} (${o.code})` }))} placeholder={t('departments.pickOffice')} />
        </Field>
      )}
      {isNew ? (
        <Field id="ac_currency" label={t('fixing.currency')}>
          <Pick id="ac_currency" value={v.currency_code} onChange={set('currency_code')} options={[{ value: OFFICE_CURRENCY, label: t('cash.officeCurrency') }, ...(currencies.data ?? []).filter((c) => c.is_active).map((c) => ({ value: c.code, label: c.code }))]} />
        </Field>
      ) : (
        <p className="text-sm text-muted-foreground">{t('cash.lockedText', { office: account.location.name, c: account.currency_code })}</p>
      )}
      <Field id="ac_name" label={t('cash.name')} error={errors.name}>
        <Input id="ac_name" value={v.name} onChange={set('name')} />
      </Field>
      {v.account_type !== 'cash' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="ac_bank" label={v.account_type === 'bank' ? t('cash.bankName') : t('cash.provider')}>
            <Input id="ac_bank" value={v.bank_name} onChange={set('bank_name')} />
          </Field>
          <Field id="ac_no" label={t('cash.accountNo')}>
            <Input id="ac_no" value={v.account_no} onChange={set('account_no')} />
          </Field>
        </div>
      )}
      <Field id="ac_opening" label={t('cash.opening')} hint={t('cash.openingHint')} error={errors.opening_balance}>
        <Input id="ac_opening" inputMode="decimal" value={v.opening_balance} onChange={(e) => set('opening_balance')(e.target.value.replace(',', '.'))} />
      </Field>
      {!isNew && (
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>{t('cash.active')}</span>
          <Switch checked={v.is_active} onCheckedChange={set('is_active')} aria-label={t('cash.active')} />
        </label>
      )}
    </FormScreen>
  );
}
