import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { searchSources } from './search-sources';

// Top-bar search (Stitch dashboards: "Search…" between the office picker and EN|FR). Typing two
// or more characters looks up the module's records by number or name (parties, documents, stock)
// through the lists' own search, five of each; Enter or a click opens the record.

export function GlobalSearch() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef(null);
  useEffect(() => {
    const id = setTimeout(() => setQ(text.trim()), 250);
    return () => clearTimeout(id);
  }, [text]);
  useEffect(() => {
    const close = (e) => !box.current?.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const sources = searchSources(module).filter((s) => can(user, module, s.perm));
  const res = useQuery({
    queryKey: ['global-search', module, q],
    enabled: q.length >= 2,
    queryFn: async ({ signal }) => {
      const parts = await Promise.all(
        sources.map(async (s) => {
          try {
            const r = await api(`${s.url}${s.url.includes('?') ? '&' : '?'}search=${encodeURIComponent(q)}&page_size=5`, { signal });
            return (r.data ?? []).slice(0, 5).map((row) => ({ ...s.row(row), group: s.key, to: s.to(row) }));
          } catch {
            return [];
          }
        }),
      );
      return parts.flat();
    },
  });
  const hits = q.length >= 2 ? (res.data ?? []) : [];
  const go = (h) => {
    setOpen(false);
    setText('');
    navigate(h.to);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') return setOpen(false);
    if (!hits.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => (a + 1) % hits.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (a - 1 + hits.length) % hits.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(hits[active] ?? hits[0]);
    }
  };
  return (
    <div ref={box} className="relative hidden md:block">
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search"
        aria-label={t('search.label')}
        placeholder={t('search.placeholder')}
        className="h-9 w-52 rounded-lg border bg-background pr-3 pl-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        value={text}
        onChange={(e) => (setText(e.target.value), setOpen(true), setActive(0))}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
        role="combobox"
        aria-expanded={open && q.length >= 2}
        aria-controls="global-search-results"
      />
      {open && q.length >= 2 && (
        <div id="global-search-results" role="listbox" className="absolute top-11 right-0 z-50 max-h-96 w-80 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
          {res.isFetching && !hits.length && <p className="px-3 py-2 text-sm text-muted-foreground">{t('search.searching')}</p>}
          {!res.isFetching && !hits.length && <p className="px-3 py-2 text-sm text-muted-foreground">{t('search.none')}</p>}
          {hits.map((h, i) => (
            <button
              key={`${h.group}-${h.to}`}
              type="button"
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => go(h)}
              className={`flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-sm ${i === active ? 'bg-accent' : ''}`}
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{h.title}</span>
                {h.sub && <span className="block truncate text-xs text-muted-foreground">{h.sub}</span>}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{t(`search.groups.${h.group}`)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
