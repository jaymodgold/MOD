import { useEffect, useRef, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { isoToText, textToIso } from '@/lib/date-text';

// Dates are typed and shown day/month/year (dd/mm/yyyy, and "dd/mm/yyyy hh:mm" with `time`), whatever the
// browser's language. The value going in and out is the ISO form of <input type="date"> / "datetime-local"
// ("2026-12-19", "2026-12-19T14:30"), so forms keep their old contract. onChange gets an event-like
// { target: { value } } so existing handlers and react-hook-form's Controller work unchanged. A date that is
// not complete or not real gives '' (a required field then complains). A small calendar button opens the
// browser's own picker.

/** Keeps the digits and writes them as dd/mm/yyyy (hh:mm), adding a separator only when a digit follows it. */
function mask(raw, time) {
  const digits = raw.replace(/\D/g, '').slice(0, time ? 12 : 8);
  const seps = time ? { 2: '/', 4: '/', 8: ' ', 10: ':' } : { 2: '/', 4: '/' };
  let out = '';
  for (let i = 0; i < digits.length; i++) out += (seps[i] ?? '') + digits[i];
  return out;
}

export function DateInput({ value, onChange, time = false, id, className, disabled, 'aria-label': ariaLabel, 'aria-invalid': invalid, placeholder }) {
  const { t } = useTranslation();
  const [text, setText] = useState(isoToText(value, time));
  const picker = useRef(null);

  // A value set from outside (a loaded record, a reset, the default) replaces what is typed.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keeps the typed text in step with the form value
    setText((cur) => (textToIso(cur, time) === (value || null) || (!value && !textToIso(cur, time)) ? cur : isoToText(value, time)));
  }, [value, time]);

  const emit = (iso) => onChange?.({ target: { value: iso ?? '' } });
  const type = (e) => {
    const next = mask(e.target.value, time);
    setText(next);
    emit(textToIso(next, time));
  };
  const openPicker = () => {
    const el = picker.current;
    if (!el) return;
    el.value = value || '';
    if (typeof el.showPicker === 'function') el.showPicker();
    else el.click();
  };
  return (
    <div className="relative">
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        className={cn('pr-10 tabular-nums', className)}
        value={text}
        onChange={type}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-invalid={invalid || (!!text && !textToIso(text, time)) || undefined}
        placeholder={placeholder ?? (time ? t('date.placeholderTime') : t('date.placeholder'))}
      />
      <button type="button" tabIndex={-1} disabled={disabled} onClick={openPicker} aria-label={t('date.pick')} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground disabled:opacity-50">
        <CalendarDays className="size-4" />
      </button>
      <input ref={picker} type={time ? 'datetime-local' : 'date'} tabIndex={-1} aria-hidden="true" className="pointer-events-none absolute right-0 bottom-0 size-0 opacity-0" onChange={(e) => (setText(isoToText(e.target.value, time)), emit(e.target.value))} />
    </div>
  );
}
