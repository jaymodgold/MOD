import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FilterSelect } from '@/components/filters';
import { Tone } from '@/components/tone';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, money, shortDate, rateText } from '@/lib/format';
import { PageHeader, FilterBar, SearchBox, Table } from '../setup/common';
import { FixStatus } from './parts';
import { STATUSES } from './alloc';

// Price fixings (Stitch "MOD Gold — Price fixing"): newest first, filters by metal, buy/sell and
// status; fixed, allocated and remaining grams per fixing.

const ALL = 'all';
const PAGE = 50;

export default function Fixings() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [f, setF] = useState({ metal: ALL, fixing_type: ALL, status: ALL });
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['fixings', 'list', { search, f, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
      if (search) p.set('search', search);
      for (const [k, v] of Object.entries(f)) if (v !== ALL) p.set(k, v);
      return api(`/bullion/fixings?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const set = (k) => (v) => (setF({ ...f, [k]: v }), setPage(1));
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const g = (x) => <span className="tabular-nums">{grams(x ?? 0)} g</span>;
  const columns = [
    { key: 'no', label: t('fixing.number'), title: true, render: (x) => <span className="font-medium">{x.fixing_no}</span> },
    { key: 'date', label: t('fixing.date'), render: (x) => shortDate(x.fixed_at) },
    { key: 'party', label: t('invoices.party'), render: (x) => x.party.name },
    { key: 'side', label: t('fixing.side'), render: (x) => <Tone tone={x.fixing_type === 'buy' ? 'blue' : 'violet'}>{t(`fixing.sides.${x.fixing_type}`)}</Tone> },
    { key: 'metal', label: t('reception.metal'), tablet: false, wide: false, render: (x) => t(`metal.${x.metal}`) },
    { key: 'weight', label: t('fixing.fixedG'), className: 'text-right', render: (x) => g(x.weight_g) },
    { key: 'rate', label: t('fixing.rate'), className: 'text-right', tablet: false, wide: false, phone: false, render: (x) => <span className="tabular-nums">{rateText(x.rate_per_g, x.currency_code)}</span> },
    { key: 'amount', label: t('payments.amount'), className: 'text-right', phone: false, render: (x) => <span className="tabular-nums">{money(x.amount, x.currency_code)}</span> },
    { key: 'alloc', label: t('fixing.allocatedG'), className: 'text-right', tablet: false, wide: false, phone: false, render: (x) => g(x.allocated_weight_g) },
    { key: 'free', label: t('fixing.remainingG'), className: 'text-right', phone: false, render: (x) => g(x.free_weight_g) },
    { key: 'status', label: t('setup.status'), render: (x) => <FixStatus status={x.status} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.fixing')}
        action={
          can(user, 'bullion', 'bullion.fixing.manage') && (
            <Button onClick={() => navigate('/bullion/fixing/new')}>
              <Plus /> {t('fixing.new')}
            </Button>
          )
        }
      />
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder={t('fixing.search')} />
        <FilterSelect label={t('reception.metal')} value={f.metal === ALL ? '' : f.metal} onChange={(v) => set('metal')(v || ALL)} options={['gold', 'silver'].map((v) => [v, t(`metal.${v}`)])} />
        <FilterSelect label={t('fixing.side')} value={f.fixing_type === ALL ? '' : f.fixing_type} onChange={(v) => set('fixing_type')(v || ALL)} options={['buy', 'sell'].map((v) => [v, t(`fixing.sides.${v}`)])} />
        <FilterSelect label={t('setup.status')} value={f.status === ALL ? '' : f.status} onChange={(v) => set('status')(v || ALL)} options={STATUSES.map((v) => [v, t(`fixing.status.${v}`)])} />
      </FilterBar>
      <Table columns={columns} rows={q.data?.data ?? []} loading={q.isPending} empty={t('fixing.empty')} onRowClick={(x) => navigate(`/bullion/fixing/${x.id}`)} rowLabel={(x) => x.fixing_no} />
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
