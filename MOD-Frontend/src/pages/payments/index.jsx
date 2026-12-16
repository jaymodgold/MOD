import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, money, shortDate } from '@/lib/format';
import { PageHeader, FilterBar, SearchBox, Table } from '../setup/common';
import { Direction, PayStatus } from './parts';
import { METHODS } from './alloc';

// Bullion payments (Stitch "MOD Gold — Payments"): money in and out, newest first, with
// filters by direction, method and status. Allocated and advance per payment.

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

export default function Payments() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [f, setF] = useState({ direction: ALL, method: ALL, status: ALL });
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['payments', 'list', { search, f, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
      if (search) p.set('search', search);
      for (const [k, v] of Object.entries(f)) if (v !== ALL) p.set(k, v);
      return api(`/bullion/payments?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const set = (k) => (v) => (setF({ ...f, [k]: v }), setPage(1));
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  // Allocated and advance per payment (Stitch): the part matched to invoices, and what is left over.
  const total = (p) => (p.method === 'metal' ? p.metal_fine_weight_g : p.amount);
  const left = (p) => (p.method === 'metal' ? p.unallocated_weight_g : p.unallocated_amount);
  const fmt = (p, v) => (p.method === 'metal' ? `${grams(v)} g` : money(v));
  // Date under the number, account under the method and currency under the amount, so the list has
  // 8 columns and does not scroll sideways.
  const sub = (x) => <span className="block text-[11px] font-normal text-muted-foreground">{x}</span>;
  const columns = [
    { key: 'no', label: t('payments.number'), title: true, render: (p) => (<><span className="font-medium text-primary">{p.payment_no}</span>{sub(shortDate(p.paid_at))}</>) },
    { key: 'who', label: t('payments.who'), wrap: true, className: 'max-w-56', render: (p) => p.party?.name ?? `${p.agent?.name} (${t('payments.agentTag')})` },
    { key: 'dir', label: t('payments.direction'), render: (p) => <Direction direction={p.direction} /> },
    { key: 'method', label: t('payments.method'), tablet: false, wrap: true, render: (p) => (<>{t(`payments.methods.${p.method}`)}{sub(p.account?.name ?? (p.metal ? t(`metal.${p.metal}`) : '—'))}</>) },
    { key: 'amount', label: t('payments.amount'), className: 'text-right', render: (p) => (<><span className="font-medium tabular-nums">{p.method === 'metal' ? `${grams(p.metal_fine_weight_g)} g` : money(p.amount)}</span>{sub(p.method === 'metal' ? t(`metal.${p.metal}`) : p.currency_code)}</>) },
    { key: 'alloc', label: t('payments.allocatedSum'), tablet: false, className: 'text-right', render: (p) => <span className="tabular-nums">{left(p) == null ? '—' : fmt(p, Number(total(p)) - Number(left(p)))}</span> },
    { key: 'adv', label: t('payments.advance'), tablet: false, className: 'text-right', render: (p) => <span className={Number(left(p)) > 0 ? 'font-medium tabular-nums text-warning' : 'tabular-nums text-muted-foreground'}>{left(p) == null ? '—' : fmt(p, left(p))}</span> },
    { key: 'status', label: t('setup.status'), render: (p) => <PayStatus status={p.status} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.payments')}
        subtitle={t('payments.subtitle')}
        action={
          can(user, 'bullion', 'bullion.payment.manage') && (
            <Button onClick={() => navigate('/bullion/payments/new')}>
              <Plus /> {t('payments.new')}
            </Button>
          )
        }
      />
      <Tabs value={f.direction} onValueChange={set('direction')}>
        <TabsList>
          <TabsTrigger value={ALL}>{t('invoices.tabAll')}</TabsTrigger>
          <TabsTrigger value="in">{t('payments.dir.in')}</TabsTrigger>
          <TabsTrigger value="out">{t('payments.dir.out')}</TabsTrigger>
        </TabsList>
      </Tabs>
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder={t('payments.search')} />
        <Filter label={t('payments.method')} value={f.method} onChange={set('method')} options={METHODS.map((v) => [v, t(`payments.methods.${v}`)])} />
        <Filter label={t('setup.status')} value={f.status} onChange={set('status')} options={['pending', 'approved', 'rejected', 'cancelled'].map((v) => [v, t(`payments.status.${v}`)])} />
        {q.data && <span className="text-xs text-muted-foreground sm:ml-auto">{t('payments.showing', { n: q.data.data.length, total: q.data.total })}</span>}
      </FilterBar>
      <Table columns={columns} rows={q.data?.data ?? []} loading={q.isPending} empty={t('payments.empty')} onRowClick={(p) => navigate(`/bullion/payments/${p.id}`)} rowLabel={(p) => p.payment_no} />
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
