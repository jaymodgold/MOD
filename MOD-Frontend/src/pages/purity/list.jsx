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

// Purity reports tab on the Lab page (B15): newest first; "To send" shows open reports not sent.

const PAGE = 50;
const FILTERS = ['all', 'to_send', 'sent', 'cancelled'];

export function PurityState({ report }) {
  const { t } = useTranslation();
  const [key, tone] =
    report.status === 'cancelled'
      ? ['cancelled', 'bg-muted text-muted-foreground']
      : report.report_sent_at
        ? ['sent', 'bg-success-soft text-success']
        : ['toSend', 'bg-warning-soft text-warning'];
  return (
    <Badge variant="outline" className={cn('border-transparent', tone)}>
      {t(`purity.state.${key}`)}
    </Badge>
  );
}

export function PurityReports() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['purity', 'list', { search, filter, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
      if (search) p.set('search', search);
      if (filter === 'to_send') p.set('sent', 'no');
      if (filter === 'sent') p.set('sent', 'yes');
      if (filter === 'cancelled') p.set('status', 'cancelled');
      return api(`/bullion/lab/purity-reports?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const columns = [
    { key: 'no', label: t('purity.no'), title: true, render: (r) => <span className="font-medium">{r.report_no}</span> },
    { key: 'customer', label: t('invoices.customer'), render: (r) => r.party.name },
    { key: 'date', label: t('invoices.date'), tablet: false, render: (r) => longDate(r.report_date) },
    { key: 'bars', label: t('purity.bars'), className: 'text-right', render: (r) => <span className="tabular-nums">{r.bar_count}</span> },
    {
      key: 'weight',
      label: t('purity.buyerWeight'),
      className: 'text-right',
      render: (r) => (
        <span className="tabular-nums">
          {grams(r.buyer_weight_g)} g{r.missing_buyer_weights > 0 && <span className="block text-xs text-warning">{t('purity.missingWeights', { count: r.missing_buyer_weights })}</span>}
        </span>
      ),
    },
    { key: 'office', label: t('reception.office'), tablet: false, render: (r) => r.location.code },
    { key: 'state', label: t('setup.status'), render: (r) => <PurityState report={r} /> },
  ];
  return (
    <div className="space-y-4">
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder={t('purity.search')} />
        <Select value={filter} onValueChange={(v) => (setFilter(v), setPage(1))}>
          <SelectTrigger className="w-full sm:w-48" aria-label={t('setup.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FILTERS.map((v) => (
              <SelectItem key={v} value={v}>
                {t(`purity.filter.${v}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {can(user, 'bullion', 'bullion.reception.manage') && (
          <Button asChild className="sm:ml-auto">
            <Link to="/bullion/lab/purity/new">
              <Plus /> {t('purity.new')}
            </Link>
          </Button>
        )}
      </FilterBar>
      <Table columns={columns} rows={q.data?.data ?? []} loading={q.isPending} empty={t('purity.empty')} onRowClick={(r) => navigate(`/bullion/lab/purity/${r.id}`)} rowLabel={(r) => r.report_no} />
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
