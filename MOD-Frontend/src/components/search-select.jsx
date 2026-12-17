import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckIcon, ChevronDownIcon, SearchIcon } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

// A dropdown you can type in: the same look as the plain select, with a search box on top.
// options = [{ value, label, search? }]; `search` is extra text to match (phone, code…). A value of
// NONE ('__none') is the "no choice" row and is reported as ''. Typing narrows the list by every
// word, in any order, ignoring case and accents; ↑ ↓ Enter and Esc work from the keyboard.

export const NONE = '__none';

const plain = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function filterOptions(options, query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return options;
  return options.filter((o) => {
    const hay = plain(`${o.label} ${o.search ?? ''}`);
    return words.every((w) => hay.includes(w));
  });
}

/** Options for a list of parties from the API: "Name (CODE)", searchable also by phone and city. */
export function partyOptionsOf(list) {
  return (list ?? []).map((p) => ({ value: String(p.id), label: `${p.name} (${p.party_code})`, search: [p.phone, p.city].filter(Boolean).join(' ') }));
}

export function SearchSelect({ id, value, onChange, options, placeholder, disabled, invalid, ariaLabel, className }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef(null);
  const shown = useMemo(() => filterOptions(options, query), [options, query]);
  const current = options.find((o) => o.value === (value || undefined));

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [active, open]);

  const choose = (o) => {
    onChange(o.value === NONE ? '' : o.value);
    setOpen(false);
    setQuery('');
  };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, shown.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (shown[active]) choose(shown[active]);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        setActive(0);
        if (!o) setQuery('');
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          data-placeholder={current ? undefined : ''}
          className={cn(
            'flex h-9 w-full items-center justify-between gap-1.5 rounded-lg border border-input bg-card py-2 pr-2 pl-3 text-sm whitespace-nowrap outline-none transition-colors focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground dark:bg-input/30 dark:hover:bg-input/50',
            className
          )}
        >
          <span className="line-clamp-1 text-left">{current ? current.label : placeholder}</span>
          <ChevronDownIcon className="pointer-events-none size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" onKeyDown={onKey}>
        <div className="flex items-center gap-2 border-b px-3">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(e) => (setQuery(e.target.value), setActive(0))}
            placeholder={t('searchSelect.search')}
            aria-label={t('searchSelect.search')}
            className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <ul ref={listRef} role="listbox" className="max-h-64 overflow-y-auto p-1">
          {shown.map((o, i) => (
            <li
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              data-active={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(o)}
              className={cn('flex cursor-default items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm', i === active && 'bg-accent text-accent-foreground')}
            >
              <span className="min-w-0 truncate">{o.label}</span>
              {o.value === value && <CheckIcon className="size-4 shrink-0" />}
            </li>
          ))}
          {!shown.length && <li className="px-2 py-3 text-center text-sm text-muted-foreground">{t('searchSelect.none')}</li>}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
