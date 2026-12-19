import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchSelect } from '@/components/search-select';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { Field, FormDialog } from '../setup/common';
import { Segmented } from '../rates/chart';
import { DateInput } from '@/components/date-input';

// Opening balance (pop-up): what a party or agent owed, or was owed, before the ERP — money in a
// currency and/or metal grams (parties only). Accounts' entries wait for Finance.

const OFFICE_CURRENCY = '__office';
const MONEY = /^\d+(\.\d{1,2})?$/;
const GRAMS = /^\d+(\.\d{1,3})?$/;

function Pick({ id, value, onChange, options, placeholder }) {
  return (
    <Select value={value || undefined} onValueChange={(v) => v && onChange(v)}>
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

export function OpeningDialog({ kind: initialKind = 'party', who, onClose }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const [v, setV] = useState({
    kind: initialKind,
    id: who ? String(who.id) : '',
    location_id: '',
    entry_date: '',
    currency_code: OFFICE_CURRENCY,
    money_side: 'debit',
    money: '',
    metal: 'gold',
    metal_side: 'debit',
    grams: '',
    remarks: '',
  });
  const [errors, setErrors] = useState({});
  const set = (k) => (x) => setV((o) => ({ ...o, [k]: x?.target ? x.target.value : x }));
  const list = useQuery({
    queryKey: [v.kind === 'party' ? 'parties' : 'agents', 'pick'],
    queryFn: async () => (await api(v.kind === 'party' ? '/parties?status=active&page_size=200' : '/agents?status=active&page_size=200')).data,
    enabled: !who,
  });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  const currencies = useQuery({ queryKey: ['currencies'], queryFn: async () => (await api('/currencies')).data });
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api('/bullion/ledger/openings', { method: 'POST', body }),
    onSuccess: (res) => {
      toast.success(res.data.pending ? t('ledger.openingPending') : t('ledger.openingSaved'));
      qc.invalidateQueries({ queryKey: ['ledger'] });
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const party = v.kind === 'party';
  const submit = (e) => {
    e.preventDefault();
    const fe = {};
    const req = t('signIn.required');
    if (!v.id) fe.id = req;
    if (!v.entry_date) fe.entry_date = req;
    if (allOffices && !v.location_id) fe.location_id = req;
    if (v.money && (!MONEY.test(v.money) || Number(v.money) <= 0)) fe.money = t('cash.badAmount');
    if (party && v.grams && (!GRAMS.test(v.grams) || Number(v.grams) <= 0)) fe.grams = t('payments.badGrams');
    if (!v.money && !(party && v.grams)) fe.money = t('ledger.needOne');
    setErrors(fe);
    if (Object.keys(fe).length) return;
    save.mutate({
      [party ? 'party_id' : 'agent_id']: Number(v.id),
      ...(allOffices && { location_id: Number(v.location_id) }),
      entry_date: new Date(`${v.entry_date}T00:00:00`).toISOString(),
      ...(v.money && { [v.money_side === 'debit' ? 'money_debit' : 'money_credit']: v.money, ...(v.currency_code !== OFFICE_CURRENCY && { currency_code: v.currency_code }) }),
      ...(party && v.grams && { metal: v.metal, [v.metal_side === 'debit' ? 'metal_debit_g' : 'metal_credit_g']: v.grams }),
      remarks: v.remarks || null,
    });
  };
  const sides = () => ['debit', 'credit'].map((s) => ({ value: s, label: t(`ledger.sides.${s}`) }));
  return (
    <FormDialog open title={t('ledger.opening')} description={t('ledger.openingText')} onClose={onClose} saving={save.isPending} saveLabel={t('setup.save')} onSubmit={submit}>
      {who ? (
        <p className="text-sm font-medium">{who.name}</p>
      ) : (
        <>
          <Field id="op_kind" label={t('ledger.who')}>
            <Segmented label={t('ledger.who')} value={v.kind} onChange={(x) => setV((o) => ({ ...o, kind: x, id: '' }))} options={['party', 'agent'].map((k) => ({ value: k, label: t(`ledger.kinds.${k}`) }))} />
          </Field>
          <Field id="op_who" label={party ? t('invoices.party') : t('parties.agent')} error={errors.id}>
            <SearchSelect id="op_who" value={v.id} onChange={set('id')} options={(list.data ?? []).map((p) => ({ value: String(p.id), label: `${p.name} (${p.party_code ?? p.agent_code})` }))} placeholder={party ? t('swap.pickParty') : t('payments.pickAgent')} />
          </Field>
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {allOffices && (
          <Field id="op_office" label={t('reception.office')} error={errors.location_id}>
            <Pick id="op_office" value={v.location_id} onChange={set('location_id')} options={(offices.data ?? []).map((o) => ({ value: String(o.id), label: `${o.name} (${o.code})` }))} placeholder={t('departments.pickOffice')} />
          </Field>
        )}
        <Field id="op_date" label={t('ledger.asOf')} error={errors.entry_date}>
          <DateInput id="op_date" value={v.entry_date} onChange={set('entry_date')} />
        </Field>
      </div>
      <fieldset className="space-y-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">{t('ledger.money')}</legend>
        <Segmented label={t('ledger.moneySide')} value={v.money_side} onChange={set('money_side')} options={sides()} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="op_money" label={t('payments.amount')} error={errors.money}>
            <Input id="op_money" inputMode="decimal" value={v.money} onChange={(e) => set('money')(e.target.value.replace(',', '.'))} />
          </Field>
          <Field id="op_currency" label={t('fixing.currency')}>
            <Pick id="op_currency" value={v.currency_code} onChange={set('currency_code')} options={[{ value: OFFICE_CURRENCY, label: t('cash.officeCurrency') }, ...(currencies.data ?? []).filter((c) => c.is_active).map((c) => ({ value: c.code, label: c.code }))]} />
          </Field>
        </div>
      </fieldset>
      {party && (
        <fieldset className="space-y-3 rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">{t('ledger.metalBalance')}</legend>
          <Segmented label={t('ledger.metalSide')} value={v.metal_side} onChange={set('metal_side')} options={sides()} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="op_metal" label={t('reception.metal')}>
              <Segmented label={t('reception.metal')} value={v.metal} onChange={set('metal')} options={['gold', 'silver'].map((m) => ({ value: m, label: t(`metal.${m}`) }))} />
            </Field>
            <Field id="op_grams" label={t('fixing.fineG')} error={errors.grams}>
              <Input id="op_grams" inputMode="decimal" value={v.grams} onChange={(e) => set('grams')(e.target.value.replace(',', '.'))} />
            </Field>
          </div>
        </fieldset>
      )}
      <Field id="op_remarks" label={t('reception.remarks')}>
        <Input id="op_remarks" value={v.remarks} onChange={set('remarks')} />
      </Field>
    </FormDialog>
  );
}
