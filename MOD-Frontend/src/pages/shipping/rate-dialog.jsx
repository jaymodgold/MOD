import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { SearchSelect } from '@/components/search-select';
import { api } from '@/lib/api';
import { Field, FormDialog } from '../setup/common';

// A shipping charge per gram (B33): an office's default, or a supplier/customer's own rate for an office. The rate
// is always in the office's own currency, so the currency is shown, never typed. Used by the Setup page and by the
// supplier/customer's Shipping tab.

export const RATE_RE = /^\d+(\.\d{1,8})?$/;
export const num = (v) => Number(v).toLocaleString(undefined, { maximumFractionDigits: 8 });

/**
 * rate: 'new' or a saved rate. partyId: the supplier/customer it is for (fixed); `partyOptions`: choose one
 * (Setup page); neither: the office default. offices: active offices with their currency; taken: office ids that
 * already have a rate of this kind (not offered for a new one).
 */
export function ShippingRateDialog({ rate, partyId = null, partyOptions = null, offices, taken = [], onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const isNew = rate === 'new';
  const [v, setV] = useState(() => ({
    location_id: isNew ? '' : String(rate.location_id),
    party_id: isNew ? '' : String(rate.party_id ?? ''),
    rate_per_g: isNew ? '' : String(Number(rate.rate_per_g)),
    is_active: isNew ? true : rate.is_active,
  }));
  const [errors, setErrors] = useState({});
  const [confirm, setConfirm] = useState(false);
  const choices = offices.filter((o) => !taken.includes(o.id));
  const office = offices.find((o) => String(o.id) === v.location_id);
  const forParty = partyId != null || partyOptions != null;
  const done = () => {
    qc.invalidateQueries({ queryKey: ['shipping-rates'] });
    onClose();
  };
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () => {
      const body = { rate_per_g: v.rate_per_g.trim() };
      if (!isNew) return api(`/bullion/shipping-rates/${rate.id}`, { method: 'PATCH', body: { ...body, is_active: v.is_active } });
      const party = partyId ?? (v.party_id ? Number(v.party_id) : null);
      return api('/bullion/shipping-rates', { method: 'POST', body: { ...body, location_id: Number(v.location_id), ...(forParty && { party_id: party }) } });
    },
    onSuccess: () => (toast.success(t('setup.saved')), done()),
    onError: (e) => setErrors({ form: e.fields?.[0]?.message ?? e.message }),
  });
  const remove = useMutation({
    mutationFn: () => api(`/bullion/shipping-rates/${rate.id}`, { method: 'DELETE' }),
    onSuccess: () => (toast.success(t('shipping.deleted')), done()),
  });
  const submit = (e) => {
    e.preventDefault();
    const err = {};
    if (isNew && !v.location_id) err.location_id = t('shipping.pickOffice');
    if (isNew && partyOptions && !v.party_id) err.party_id = t('shipping.pickParty');
    if (!RATE_RE.test(v.rate_per_g.trim()) || Number(v.rate_per_g) <= 0) err.rate_per_g = t('shipping.badRate');
    setErrors(err);
    if (!Object.keys(err).length) save.mutate();
  };
  const title = isNew ? t(forParty ? 'shipping.newParty' : 'shipping.newDefault') : t(forParty ? 'shipping.editParty' : 'shipping.editDefault', { office: rate.location.code });
  return (
    <FormDialog
      open
      title={title}
      onClose={onClose}
      onSubmit={submit}
      saving={save.isPending}
      extra={
        !isNew &&
        (confirm ? (
          <span className="flex items-center gap-2 text-sm">
            {t('shipping.sure')}
            <Button type="button" size="sm" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>
              {t('shipping.yesDelete')}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setConfirm(false)}>
              {t('setup.cancel')}
            </Button>
          </span>
        ) : (
          <Button type="button" variant="ghost" className="text-destructive" onClick={() => setConfirm(true)}>
            <Trash2 /> {t('shipping.delete')}
          </Button>
        ))
      }
    >
      {partyOptions && (
        <Field id="sr_party" label={t('shipping.party')} error={errors.party_id}>
          {isNew ? (
            <SearchSelect id="sr_party" value={v.party_id} onChange={(x) => setV({ ...v, party_id: x })} options={partyOptions} placeholder={t('shipping.pickParty')} invalid={!!errors.party_id} />
          ) : (
            <p className="py-2 font-medium">{rate.party?.name}</p>
          )}
        </Field>
      )}
      <Field id="sr_office" label={t('shipping.office')} error={errors.location_id}>
        {isNew ? (
          <Select value={v.location_id || undefined} onValueChange={(x) => setV({ ...v, location_id: x })} disabled={!choices.length}>
            <SelectTrigger id="sr_office" className="w-full" aria-invalid={!!errors.location_id}>
              <SelectValue placeholder={choices.length ? t('shipping.pickOffice') : t('shipping.noOffice')} />
            </SelectTrigger>
            <SelectContent>
              {choices.map((o) => (
                <SelectItem key={o.id} value={String(o.id)}>
                  {o.code} — {o.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="py-2 font-medium">
            {rate.location.code} — {rate.location.name}
          </p>
        )}
      </Field>
      <Field id="sr_rate" label={t('shipping.rate')} error={errors.rate_per_g} hint={office ? t('shipping.currencyHint', { currency: office.currency_code }) : t('shipping.currencyUnknown')}>
        <div className="flex items-center gap-2">
          <Input id="sr_rate" inputMode="decimal" className="tabular-nums" value={v.rate_per_g} aria-invalid={!!errors.rate_per_g} onChange={(e) => setV({ ...v, rate_per_g: e.target.value.replace(',', '.') })} />
          <span className="shrink-0 text-sm text-muted-foreground">{office ? t('shipping.perGram', { currency: office.currency_code }) : ''}</span>
        </div>
      </Field>
      {!isNew && (
        <div className="flex items-center justify-between gap-4 border-t pt-4">
          <label htmlFor="sr_active" className="font-medium">
            {t('setup.active')}
          </label>
          <Switch id="sr_active" checked={v.is_active} onCheckedChange={(x) => setV({ ...v, is_active: x })} />
        </div>
      )}
      {errors.form && (
        <p role="alert" className="text-sm text-destructive">
          {errors.form}
        </p>
      )}
    </FormDialog>
  );
}
