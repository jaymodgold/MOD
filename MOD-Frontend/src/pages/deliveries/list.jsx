import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, longDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { FilterBar, SearchBox, Table } from '../setup/common';

// Deliveries tab on the Inventory page (B16): newest first.

const PAGE = 50;

export function DeliveryStatus({ status }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', status === 'delivered' ? 'bg-success-soft text-success' : 'bg-muted text-muted-foreground')}>
      {t(`delivery.status.${status}`)}
    </Badge>
  );
}

export function Deliveries() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['deliveries', 'list', { search, status, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
      if (search) p.set('search', search);
      if (status !== 'all') p.set('status', status);
      return api(`/bullion/deliveries?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const columns = [
    { key: 'no', label: t('delivery.no'), title: true, render: (d) => <span className="font-medium">{d.delivery_no}</span> },
    { key: 'date', label: t('delivery.date'), render: (d) => longDate(d.delivered_at) },
    { key: 'to', label: t('delivery.to'), render: (d) => d.delivered_to.name },
    { key: 'by', label: t('delivery.by'), tablet: false, render: (d) => d.delivered_by.name },
    { key: 'pieces', label: t('delivery.pieces'), className: 'text-right tabular-nums', render: (d) => d.piece_count },
    { key: 'gross', label: t('stock.col.gross'), className: 'text-right tabular-nums', render: (d) => grams(d.gross_weight_g) },
    { key: 'office', label: t('stock.col.office'), tablet: false, render: (d) => d.location.code },
    { key: 'status', label: t('setup.status'), render: (d) => <DeliveryStatus status={d.status} /> },
  ];
  return (
    <div className="space-y-4">
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder={t('delivery.search')} />
        <Select value={status} onValueChange={(v) => (setStatus(v), setPage(1))}>
          <SelectTrigger className="w-full sm:w-48" aria-label={t('setup.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {['all', 'delivered', 'cancelled'].map((v) => (
              <SelectItem key={v} value={v}>
                {v === 'all' ? t('setup.allStatuses') : t(`delivery.status.${v}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {can(user, 'bullion', 'bullion.stock.manage') && (
          <Button asChild className="sm:ml-auto">
            <Link to="/bullion/deliveries/new">
              <Plus /> {t('delivery.new')}
            </Link>
          </Button>
        )}
      </FilterBar>
      <Table columns={columns} rows={q.data?.data ?? []} loading={q.isPending} empty={t('delivery.empty')} onRowClick={(d) => navigate(`/bullion/deliveries/${d.id}`)} rowLabel={(d) => d.delivery_no} />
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
