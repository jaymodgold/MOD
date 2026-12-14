import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Field } from '../setup/common';
import { METALS } from './rules';

// What every new stock row shares (B19): office, category, metal, karat with its purity %, and
// for tagged pieces the making charge (category default unless typed). The karat list is the
// office's current rate sheet; picking one fills its purity %.

export function BatchFields({ b, set, errors, setup, prefix = 'b' }) {
  const { t } = useTranslation();
  const cat = setup.categories.find((c) => String(c.id) === String(b.category_id));
  const karats = (setup.rates?.data ?? []).filter((r) => r.metal === b.metal);
  const e = (k) => (errors[k] ? t(`jstock.err.${errors[k]}`) : undefined);
  const pickKarat = (name) => {
    const r = karats.find((x) => x.purity_name === name.trim().toUpperCase());
    set({ purity_name: name, ...(r && { purity_pct: String(Number(r.purity_pct)) }) });
  };
  const tagged = cat?.tracking_type !== 'weight';
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {setup.allOffices && (
        <Field id={`${prefix}_office`} label={t('jstock.office')} error={e('location_id')}>
          <Select value={b.location_id} onValueChange={(v) => set({ location_id: v })}>
            <SelectTrigger id={`${prefix}_office`} className="w-full" aria-label={t('jstock.office')}>
              <SelectValue placeholder={t('jstock.chooseOffice')} />
            </SelectTrigger>
            <SelectContent>
              {setup.offices.map((o) => (
                <SelectItem key={o.id} value={String(o.id)}>{`${o.code} · ${o.name}`}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      <Field id={`${prefix}_cat`} label={t('jstock.category')} error={e('category_id')}>
        <Select value={b.category_id} onValueChange={(v) => set({ category_id: v })}>
          <SelectTrigger id={`${prefix}_cat`} className="w-full" aria-label={t('jstock.category')}>
            <SelectValue placeholder={t('jstock.chooseCategory')} />
          </SelectTrigger>
          <SelectContent>
            {setup.categories.map((c) => (
              <SelectItem key={c.id} value={String(c.id)}>{`${c.name} · ${t(`jstock.tracking.${c.tracking_type}`)}`}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${prefix}_metal`} label={t('jstock.metal')}>
        <Select value={b.metal} onValueChange={(v) => set({ metal: v })}>
          <SelectTrigger id={`${prefix}_metal`} className="w-full" aria-label={t('jstock.metal')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {METALS.map((m) => (
              <SelectItem key={m} value={m}>{t(`jstock.metals.${m}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id={`${prefix}_karat`} label={t('jstock.karat')} error={e('purity_name')} hint={karats.length ? undefined : t('jstock.noRates')}>
        <Input id={`${prefix}_karat`} list={`${prefix}_karats`} value={b.purity_name} onChange={(ev) => pickKarat(ev.target.value)} placeholder="22K" />
        <datalist id={`${prefix}_karats`}>
          {karats.map((r) => (
            <option key={r.purity_name} value={r.purity_name} />
          ))}
        </datalist>
      </Field>
      <Field id={`${prefix}_pct`} label={t('jstock.purityPct')} error={e('purity_pct')}>
        <Input id={`${prefix}_pct`} inputMode="decimal" value={b.purity_pct} onChange={(ev) => set({ purity_pct: ev.target.value })} placeholder="91.6" />
      </Field>
      {tagged && (
        <Field id={`${prefix}_making`} label={t('jstock.making')} error={e('making_value')} hint={cat?.making_charge_value != null ? t('jstock.categoryDefault', { v: cat.making_charge_value, type: t(`jstock.makingTypes.${cat.making_charge_type}`) }) : undefined}>
          <div className="flex gap-2">
            <Select value={b.making_type} onValueChange={(v) => set({ making_type: v })}>
              <SelectTrigger className="w-36 shrink-0" aria-label={t('jstock.makingType')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {['category', 'per_gram', 'per_piece'].map((k) => (
                  <SelectItem key={k} value={k}>{k === 'category' ? t('jstock.fromCategory') : t(`jstock.makingTypes.${k}`)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {b.making_type !== 'category' && <Input id={`${prefix}_making`} inputMode="decimal" aria-label={t('jstock.makingValue')} value={b.making_value} onChange={(ev) => set({ making_value: ev.target.value })} />}
          </div>
        </Field>
      )}
    </div>
  );
}
