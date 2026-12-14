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
import { InvoiceStatus, PaymentStatus } from './parts';

// Bullion invoices list (Stitch "MOD Gold — Bullion invoices"): filters by type, pricing, status
// and payment; newest first. "New purchase" opens the ledger-style purchase page (B3.2).

const ALL = 'all';
const PAGE = 50;

function Filter({ label, value, onChange, options }) {
  const { t } = useTranslation();
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger className="w-full sm:w-40" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{t('invoices.allOf', { what: label })}</SelectItem>
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v}>{l}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export default function Invoices() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [f, setF] = useState({ invoice_type: ALL, pricing_type: ALL, status: ALL, payment_status: ALL });
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['invoices', 'list', { search, f, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
      if (search) p.set('search', search);
      for (const [k, v] of Object.entries(f)) if (v !== ALL) p.set(k, v);
      return api(`/bullion/invoices?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const set = (k) => (v) => (setF({ ...f, [k]: v }), setPage(1));
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const unfixed = (i) => (i.pricing_type === 'unfixed' ? Number(i.total_fine_weight_g ?? 0) - Number(i.fixed_weight_g ?? 0) - Number(i.metal_settled_weight_g ?? 0) : null);
  const columns = [
    { key: 'no', label: t('invoices.number'), title: true, render: (i) => <span className="font-medium">{i.invoice_no}</span> },
    { key: 'date', label: t('invoices.date'), render: (i) => longDate(i.invoice_date) },
    { key: 'party', label: t('invoices.party'), render: (i) => i.party.name },
    { key: 'type', label: t('invoices.typeCol'), tablet: false, render: (i) => t(`invoices.type.${i.invoice_type}`) },
    { key: 'pricing', label: t('invoices.pricing'), tablet: false, render: (i) => t(`invoices.pricingType.${i.pricing_type}`) },
    { key: 'fine', label: t('invoices.fineG'), className: 'text-right', render: (i) => <span className="tabular-nums">{i.total_fine_weight_g == null ? '—' : grams(i.total_fine_weight_g)}</span> },
    { key: 'unfixed', label: t('invoices.unfixedG'), className: 'text-right', tablet: false, phone: false, render: (i) => <span className="tabular-nums">{unfixed(i) == null ? '—' : grams(unfixed(i))}</span> },
    { key: 'total', label: t('invoices.total'), className: 'text-right', render: (i) => <span className="tabular-nums">{i.total_amount == null ? '—' : money(i.total_amount, i.currency_code)}</span> },
    { key: 'paid', label: t('invoices.paid'), className: 'text-right', tablet: false, render: (i) => <span className="tabular-nums">{money(i.paid_amount ?? 0, i.currency_code)}</span> },
    { key: 'pay', label: t('invoices.paymentCol'), render: (i) => <PaymentStatus status={i.payment_status} /> },
    { key: 'status', label: t('setup.status'), render: (i) => <InvoiceStatus status={i.status} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.invoices')}
        subtitle={t('invoices.subtitle')}
        action={can(user, 'bullion', 'bullion.invoice.manage') && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => navigate('/bullion/invoices/new?type=sale')}><Plus /> {t('invoices.newSale')}</Button>
            <Button onClick={() => navigate('/bullion/invoices/new')}><Plus /> {t('invoices.newPurchase')}</Button>
          </div>
        )}
      />
      <div className="flex flex-col flex-wrap gap-3 sm:flex-row">
        <SearchBox value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder={t('invoices.search')} />
        <Filter label={t('invoices.typeCol')} value={f.invoice_type} onChange={set('invoice_type')} options={['purchase', 'sale'].map((v) => [v, t(`invoices.type.${v}`)])} />
        <Filter label={t('invoices.pricing')} value={f.pricing_type} onChange={set('pricing_type')} options={['fixed', 'unfixed'].map((v) => [v, t(`invoices.pricingType.${v}`)])} />
        <Filter label={t('setup.status')} value={f.status} onChange={set('status')} options={['provisional', 'final', 'cancelled'].map((v) => [v, t(`invoices.status.${v}`)])} />
        <Filter label={t('invoices.paymentCol')} value={f.payment_status} onChange={set('payment_status')} options={['unpaid', 'partly_paid', 'paid', 'overpaid'].map((v) => [v, t(`invoices.payment.${v}`)])} />
      </div>
      <Table columns={columns} rows={q.data?.data ?? []} loading={q.isPending} empty={t('invoices.empty')} onRowClick={(i) => navigate(`/bullion/invoices/${i.id}`)} rowLabel={(i) => i.invoice_no} />
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('rates.prev')}</Button>
          <span className="text-muted-foreground">{t('rates.page', { page, pages })}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t('rates.next')}</Button>
        </div>
      )}
    </div>
  );
}
