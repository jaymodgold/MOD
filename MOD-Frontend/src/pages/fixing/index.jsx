import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, longDate, money } from '@/lib/format';
import { PageHeader, SearchBox, Table } from '../setup/common';
import { FixStatus } from './parts';
import { STATUSES } from './alloc';

// Price fixings (Stitch "MOD Gold — Price fixing"): newest first, filters by metal, buy/sell and
// status; fixed, allocated and remaining grams per fixing.

const ALL = 'all';
const PAGE = 50;

function Filter({ label, value, onChange, options }) {
  const { t } = useTranslation();
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger className="w-full sm:w-44" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{t('invoices.allOf', { what: label })}</SelectItem>
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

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
    { key: 'date', label: t('fixing.date'), render: (x) => longDate(x.fixed_at) },
    { key: 'party', label: t('invoices.party'), render: (x) => x.party.name },
    { key: 'side', label: t('fixing.side'), render: (x) => t(`fixing.sides.${x.fixing_type}`) },
    { key: 'metal', label: t('reception.metal'), tablet: false, render: (x) => t(`metal.${x.metal}`) },
    { key: 'weight', label: t('fixing.fixedG'), className: 'text-right', render: (x) => g(x.weight_g) },
    { key: 'rate', label: t('fixing.rate'), className: 'text-right', tablet: false, phone: false, render: (x) => <span className="tabular-nums">{money(x.rate_per_g, x.currency_code)}</span> },
    { key: 'amount', label: t('payments.amount'), className: 'text-right', phone: false, render: (x) => <span className="tabular-nums">{money(x.amount, x.currency_code)}</span> },
    { key: 'alloc', label: t('fixing.allocatedG'), className: 'text-right', tablet: false, phone: false, render: (x) => g(x.allocated_weight_g) },
    { key: 'free', label: t('fixing.remainingG'), className: 'text-right', phone: false, render: (x) => g(x.free_weight_g) },
    { key: 'status', label: t('setup.status'), render: (x) => <FixStatus status={x.status} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.fixing')}
        subtitle={t('fixing.subtitle')}
        action={
          can(user, 'bullion', 'bullion.fixing.manage') && (
            <Button onClick={() => navigate('/bullion/fixing/new')}>
              <Plus /> {t('fixing.new')}
            </Button>
          )
        }
      />
      <div className="flex flex-col flex-wrap gap-3 sm:flex-row">
        <SearchBox value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder={t('fixing.search')} />
        <Filter label={t('reception.metal')} value={f.metal} onChange={set('metal')} options={['gold', 'silver'].map((v) => [v, t(`metal.${v}`)])} />
        <Filter label={t('fixing.side')} value={f.fixing_type} onChange={set('fixing_type')} options={['buy', 'sell'].map((v) => [v, t(`fixing.sides.${v}`)])} />
        <Filter label={t('setup.status')} value={f.status} onChange={set('status')} options={STATUSES.map((v) => [v, t(`fixing.status.${v}`)])} />
      </div>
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
