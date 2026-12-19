import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

// A rate box that can be typed for 1 gram or for a weight type from Setup (ounce, tola, a bar…). The
// form value stays the rate PER GRAM (what the invoice stores and what every total uses); typing for a
// weight type divides by its grams (8 decimals, as the API takes). With no weight type in Setup, only
// the plain box shows.

const RATE = /^\d+(\.\d{1,8})?$/;

export function RateInput({ id, value, onChange, weights, placeholder, invalid, 'aria-label': ariaLabel }) {
  const { t } = useTranslation();
  const [unit, setUnit] = useState('gram'); // 'gram' or 'w<id>'
  const [typed, setTyped] = useState('');
  const grams = unit.startsWith('w') ? Number(weights.find((w) => `w${w.id}` === unit)?.weight_g ?? 1) : 1;
  const perGram = (text, g) => (RATE.test(text) && Number(text) > 0 ? String(Number((Number(text) / g).toFixed(8))) : '');
  const typedOf = (v, g) => (v === '' || v == null || !Number.isFinite(Number(v)) ? '' : String(Number((Number(v) * g).toFixed(4))));

  // A value set from outside (a loaded invoice, a reset) replaces what was typed for the weight type.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keeps the typed text in step with the form value
    if (grams !== 1) setTyped((cur) => (perGram(cur, grams) === (value ?? '') ? cur : typedOf(value, grams)));
  }, [value, grams]);

  const pick = (u) => {
    const g = u.startsWith('w') ? Number(weights.find((w) => `w${w.id}` === u)?.weight_g ?? 1) : 1;
    setUnit(u);
    setTyped(typedOf(value, g));
  };
  const type = (e) => {
    const text = e.target.value.replace(',', '.');
    if (grams === 1) return onChange(text);
    setTyped(text);
    onChange(perGram(text, grams) || (text === '' ? '' : text)); // an unfinished or wrong number stays visible to the checks
  };
  return (
    <div className="space-y-1">
      <div className="flex gap-2">
        <Input id={id} aria-label={ariaLabel} aria-invalid={invalid} inputMode="decimal" placeholder={placeholder} value={grams === 1 ? (value ?? '') : typed} onChange={type} />
        {weights.length > 0 && (
          <Select value={unit} onValueChange={pick}>
            <SelectTrigger className="w-40 shrink-0" aria-label={t('invoices.rateFor')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="gram">{t('metal.units.gram')}</SelectItem>
              {weights.map((w) => (
                <SelectItem key={w.id} value={`w${w.id}`}>
                  {w.name} ({Number(w.weight_g)} g)
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {grams !== 1 && RATE.test(value ?? '') && <p className="text-xs tabular-nums text-muted-foreground">{t('metal.perGram', { value })}</p>}
    </div>
  );
}
