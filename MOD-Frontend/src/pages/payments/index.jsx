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
  const amount = (p) => (p.method === 'metal' ? `${grams(p.metal_fine_weight_g)} g` : money(p.amount, p.currency_code));
  const columns = [
    { key: 'no', label: t('payments.number'), title: true, render: (p) => <span className="font-medium">{p.payment_no}</span> },
    { key: 'date', label: t('payments.date'), render: (p) => longDate(p.paid_at) },
    { key: 'who', label: t('payments.who'), render: (p) => p.party?.name ?? `${p.agent?.name} (${t('payments.agentTag')})` },
    { key: 'dir', label: t('payments.direction'), render: (p) => <Direction direction={p.direction} /> },
    { key: 'method', label: t('payments.method'), tablet: false, render: (p) => t(`payments.methods.${p.method}`) },
    { key: 'account', label: t('payments.account'), tablet: false, phone: false, render: (p) => p.account?.name ?? (p.metal ? t(`metal.${p.metal}`) : '—') },
    { key: 'amount', label: t('payments.amount'), className: 'text-right', render: (p) => <span className="tabular-nums">{amount(p)}</span> },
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
      <div className="flex flex-col flex-wrap gap-3 sm:flex-row">
        <SearchBox value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder={t('payments.search')} />
        <Filter label={t('payments.direction')} value={f.direction} onChange={set('direction')} options={['in', 'out'].map((v) => [v, t(`payments.dir.${v}`)])} />
        <Filter label={t('payments.method')} value={f.method} onChange={set('method')} options={METHODS.map((v) => [v, t(`payments.methods.${v}`)])} />
        <Filter label={t('setup.status')} value={f.status} onChange={set('status')} options={['pending', 'approved', 'rejected', 'cancelled'].map((v) => [v, t(`payments.status.${v}`)])} />
      </div>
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
