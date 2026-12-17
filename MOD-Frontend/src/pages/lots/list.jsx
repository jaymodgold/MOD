import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SearchSelect, NONE, partyOptionsOf } from '@/components/search-select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { money, ounces, rate, shortDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { FilterBar, PageHeader, SearchBox, Table } from '../setup/common';

// Metal lots (B21): newest first. Filter by metal, status and party; a party's own share shows
// when one is chosen.

const PAGE = 50;

export function LotStatus({ status }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', status === 'open' ? 'bg-success-soft text-success' : 'bg-muted text-muted-foreground')}>
      {t(`lot.status.${status}`)}
    </Badge>
  );
}

export default function Lots() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [metal, setMetal] = useState('all');
  const [status, setStatus] = useState('all');
  const [party, setParty] = useState('');
  const [page, setPage] = useState(1);
  const parties = useQuery({ queryKey: ['parties', 'pick'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data });
  const q = useQuery({
    queryKey: ['lots', 'list', { search, metal, status, party, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
      if (search) p.set('search', search);
      if (metal !== 'all') p.set('metal', metal);
      if (status !== 'all') p.set('status', status);
      if (party) p.set('party_id', party);
      return api(`/bullion/metal-lots?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const pick = (set) => (v) => (set(v), setPage(1));
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const columns = [
    { key: 'no', label: t('lot.no'), title: true, render: (l) => <span className="font-medium">{l.lot_no}</span> },
    { key: 'date', label: t('lot.date'), render: (l) => shortDate(l.lot_date) },
    { key: 'metal', label: t('lot.metal'), tablet: false, render: (l) => t(`metal.${l.metal}`) },
    { key: 'oz', label: t('lot.oz'), className: 'text-right tabular-nums', render: (l) => ounces(l.totals.weight_oz) },
    { key: 'avg', label: t('lot.avgRate'), className: 'text-right tabular-nums', render: (l) => rate(l.totals.average_rate_per_oz, l.currency_code) },
    { key: 'value', label: t('lot.value'), tablet: false, className: 'text-right tabular-nums', render: (l) => money(l.totals.value, l.currency_code) },
    party
      ? { key: 'share', label: t('lot.partyShare'), className: 'text-right tabular-nums', render: (l) => ounces(l.party_weight_oz) }
      : { key: 'parties', label: t('lot.parties'), tablet: false, render: (l) => (l.parties.length ? (l.parties.length === 1 ? l.parties[0].party.name : t('lot.partyCount', { count: l.parties.length })) : t('lot.noParties')) },
    { key: 'free', label: t('lot.free'), tablet: false, className: 'text-right tabular-nums', render: (l) => ounces(l.totals.free_oz) },
    { key: 'office', label: t('stock.col.office'), tablet: false, render: (l) => l.location.code },
    { key: 'status', label: t('setup.status'), render: (l) => <LotStatus status={l.status} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('lot.title')}
        subtitle={t('lot.subtitle')}
        action={
          can(user, 'bullion', 'bullion.lot.manage') && (
            <Button asChild>
              <Link to="/bullion/metal-lots/new">
                <Plus /> {t('lot.new')}
              </Link>
            </Button>
          )
        }
      />
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={search} onChange={pick(setSearch)} placeholder={t('lot.search')} />
        <div className="w-full sm:w-64">
          <SearchSelect
            id="lot_party"
            ariaLabel={t('lot.party')}
            value={party}
            onChange={pick(setParty)}
            placeholder={t('lot.allParties')}
            options={[{ value: NONE, label: t('lot.allParties') }, ...partyOptionsOf(parties.data)]}
          />
        </div>
        <Select value={metal} onValueChange={(v) => v && pick(setMetal)(v)}>
          <SelectTrigger className="w-full sm:w-40" aria-label={t('lot.metal')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {['all', 'gold', 'silver'].map((v) => (
              <SelectItem key={v} value={v}>
                {v === 'all' ? t('invoices.allOf', { what: t('lot.metal') }) : t(`metal.${v}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v) => v && pick(setStatus)(v)}>
          <SelectTrigger className="w-full sm:w-40" aria-label={t('setup.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {['all', 'open', 'cancelled'].map((v) => (
              <SelectItem key={v} value={v}>
                {v === 'all' ? t('setup.allStatuses') : t(`lot.status.${v}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterBar>
      <Table columns={columns} rows={q.data?.data ?? []} loading={q.isPending} empty={t('lot.empty')} onRowClick={(l) => navigate(`/bullion/metal-lots/${l.id}`)} rowLabel={(l) => l.lot_no} />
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
