import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';
import { shortDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { FilterBar, SearchBox, Table } from '../setup/common';

// Lab lots (B2.5): newest first, with how many bars have their result.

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

export function Lots() {
  const { t } = useTranslation();
  const navigate = useNavigate();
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
  const columns = [
    { key: 'no', label: t('lots.no'), title: true, render: (l) => <span className="font-medium">{l.lot_no}</span> },
    { key: 'type', label: t('lots.type'), render: (l) => t(`lots.types.${l.lot_type}`) },
    { key: 'lab', label: t('lots.lab'), render: (l) => l.lab.name },
    { key: 'office', label: t('reception.office'), tablet: false, render: (l) => l.location.code },
    { key: 'bars', label: t('lots.results'), className: 'text-right', render: (l) => <span className="tabular-nums">{`${l.result_count} / ${l.piece_count}`}</span> },
    { key: 'date', label: t('lots.createdAt'), tablet: false, render: (l) => shortDateTime(l.created_at) },
    { key: 'status', label: t('setup.status'), render: (l) => <LotStatus status={l.status} /> },
  ];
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
      </FilterBar>
      <Table columns={columns} rows={q.data?.data ?? []} loading={q.isPending} empty={t('lots.empty')} onRowClick={(l) => navigate(`/bullion/lab/lots/${l.id}`)} rowLabel={(l) => l.lot_no} />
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
