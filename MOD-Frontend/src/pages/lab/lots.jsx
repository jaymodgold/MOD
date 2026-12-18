import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';
import { shortDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { FilterBar, SearchBox } from '../setup/common';
import { LotTree } from './lot-tree';

// Lab lots (B2.5): newest first, with how many bars have their result. A lot opens to show its bars
// grouped by reception, with each result (lot-tree.jsx).

const ALL = 'all';
const PAGE = 50;
const TONE = { open: 'bg-info-soft text-info', sent: 'bg-warning-soft text-warning', completed: 'bg-success-soft text-success', cancelled: 'bg-muted text-muted-foreground' };

export function LotStatus({ status }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', TONE[status])}>
      {t(`lots.status.${status}`)}
    </Badge>
  );
}

function LotRow({ lot }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
        <Button variant="ghost" size="icon-sm" aria-expanded={open} aria-label={t(open ? 'lots.collapse' : 'lots.expand', { no: lot.lot_no })} onClick={() => setOpen(!open)}>
          <Chevron className="size-4" />
        </Button>
        <Link className="font-medium hover:underline" to={`/bullion/lab/lots/${lot.id}`}>
          {lot.lot_no}
        </Link>
        <span className="text-muted-foreground">{t(`lots.types.${lot.lot_type}`)}</span>
        <span>{lot.lab.name}</span>
        <span className="text-muted-foreground">{lot.location.code}</span>
        <span className="ml-auto flex items-center gap-4">
          <span className="tabular-nums">{`${lot.result_count} / ${lot.piece_count}`}</span>
          <span className="hidden text-muted-foreground sm:inline">{shortDateTime(lot.created_at)}</span>
          <LotStatus status={lot.status} />
        </span>
      </div>
      {open && <LotTree lotId={lot.id} />}
    </div>
  );
}

export function Lots({ canEdit }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(ALL);
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['lab', 'lots', { search, status, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
      if (search) p.set('search', search);
      if (status !== ALL) p.set('status', status);
      return api(`/bullion/lab/lots?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const filter = (set) => (v) => (set(v), setPage(1));
  return (
    <div className="space-y-4">
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={search} onChange={filter(setSearch)} placeholder={t('lots.search')} />
        <Select value={status} onValueChange={filter(setStatus)}>
          <SelectTrigger className="w-full sm:w-48" aria-label={t('setup.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[ALL, 'open', 'sent', 'completed', 'cancelled'].map((v) => (
              <SelectItem key={v} value={v}>
                {v === ALL ? t('setup.allStatuses') : t(`lots.status.${v}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {canEdit && (
          <Button asChild>
            <Link to="/bullion/lab/lots/new">{t('lots.new')}</Link>
          </Button>
        )}
      </FilterBar>
      <div className="space-y-3">
        {q.isPending && <p className="text-sm text-muted-foreground">…</p>}
        {(q.data?.data ?? []).map((l) => (
          <LotRow key={l.id} lot={l} />
        ))}
        {!q.isPending && !(q.data?.data ?? []).length && <p className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{t('lots.empty')}</p>}
      </div>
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
    </div>
  );
}
