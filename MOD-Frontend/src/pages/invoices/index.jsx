import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DateRange, FilterSelect } from '@/components/filters';
import { Tone } from '@/components/tone';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, money, shortDate } from '@/lib/format';
import { PageHeader, FilterBar, SearchBox, Table } from '../setup/common';
import { InvoiceStatus, PaymentStatus } from './parts';

// Bullion invoices list (Stitch "MOD Gold — Bullion invoices"): filters by type, pricing, status
// and payment; newest first. "New purchase" opens the ledger-style purchase page (B3.2).

const ALL = 'all';
const PAGE = 50;

export default function Invoices() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [f, setF] = useState({ invoice_type: ALL, metal: ALL, pricing_type: ALL, status: ALL, payment_status: ALL });
  const [range, setRange] = useState({ from: '', to: '' });
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['invoices', 'list', { search, f, range, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
      if (search) p.set('search', search);
      for (const [k, v] of Object.entries(f)) if (v !== ALL) p.set(k, v);
      if (range.from) p.set('from', new Date(`${range.from}T00:00:00`).toISOString());
      if (range.to) p.set('to', new Date(`${range.to}T23:59:59.999`).toISOString());
      return api(`/bullion/invoices?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const set = (k) => (v) => (setF({ ...f, [k]: v }), setPage(1));
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const unfixed = (i) => (i.pricing_type === 'unfixed' ? Number(i.total_fine_weight_g ?? 0) - Number(i.fixed_weight_g ?? 0) - Number(i.metal_settled_weight_g ?? 0) : null);
  const columns = [
    { key: 'no', label: t('invoices.number'), title: true, render: (i) => <span className="font-medium">{i.invoice_no}</span> },
    { key: 'date', label: t('invoices.date'), render: (i) => shortDate(i.invoice_date) },
    { key: 'party', label: t('invoices.party'), render: (i) => i.party.name },
    { key: 'type', label: t('invoices.typeCol'), tablet: false, render: (i) => t(`invoices.type.${i.invoice_type}`) },
    { key: 'metal', label: t('reception.metal'), tablet: false, render: (i) => (i.metal ? t(`metal.${i.metal}`) : '—') },
    { key: 'pricing', label: t('invoices.pricing'), tablet: false, render: (i) => <Tone tone={i.pricing_type === 'fixed' ? 'blue' : 'amber'}>{t(`invoices.pricingType.${i.pricing_type}`)}</Tone> },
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
        action={
          can(user, 'bullion', 'bullion.invoice.manage') && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button>
                  <Plus /> {t('invoices.newInvoice')} <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => navigate('/bullion/invoices/new')}>{t('invoices.newPurchase')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigate('/bullion/invoices/new?type=sale')}>{t('invoices.newSale')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      />
      <Tabs value={f.invoice_type} onValueChange={set('invoice_type')}>
        <TabsList>
          <TabsTrigger value={ALL}>{t('invoices.tabAll')}</TabsTrigger>
          <TabsTrigger value="purchase">{t('invoices.tabPurchase')}</TabsTrigger>
          <TabsTrigger value="sale">{t('invoices.tabSales')}</TabsTrigger>
        </TabsList>
      </Tabs>
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={search} onChange={(v) => (setSearch(v), setPage(1))} placeholder={t('invoices.search')} />
        <FilterSelect label={t('reception.metal')} value={f.metal === ALL ? '' : f.metal} onChange={(v) => set('metal')(v || ALL)} options={['gold', 'silver'].map((v) => [v, t(`metal.${v}`)])} />
        <FilterSelect label={t('invoices.pricing')} value={f.pricing_type === ALL ? '' : f.pricing_type} onChange={(v) => set('pricing_type')(v || ALL)} options={['fixed', 'unfixed'].map((v) => [v, t(`invoices.pricingType.${v}`)])} />
        <FilterSelect label={t('setup.status')} value={f.status === ALL ? '' : f.status} onChange={(v) => set('status')(v || ALL)} options={['provisional', 'final', 'cancelled'].map((v) => [v, t(`invoices.status.${v}`)])} />
        <FilterSelect label={t('invoices.paymentFilter')} value={f.payment_status === ALL ? '' : f.payment_status} onChange={(v) => set('payment_status')(v || ALL)} options={['unpaid', 'partly_paid', 'paid', 'overpaid'].map((v) => [v, t(`invoices.payment.${v}`)])} />
        <DateRange from={range.from} to={range.to} onChange={(r) => (setRange(r), setPage(1))} />
      </FilterBar>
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
