import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DateRange, FilterSelect } from '@/components/filters';
import { Tone } from '@/components/tone';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, shortDate } from '@/lib/format';
import { PageHeader, FilterBar, SearchBox, Table } from '../setup/common';
import { StatusBadge } from './parts';

// Receptions from the Stitch design ("MOD Gold — Receptions"): newest first, pages of 50.

const ALL = 'all';
const PAGE = 50;
const STATUSES = ['received', 'in_lab', 'tested', 'invoiced', 'closed', 'cancelled', 'returned'];

export default function Receptions() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [metal, setMetal] = useState(ALL);
  const [entry, setEntry] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const filter = (set) => (v) => (set(v), setPage(1));

  const q = useQuery({
    queryKey: ['receptions', 'list', { search, metal, entry, status, from, to, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
      if (search) p.set('search', search);
      if (metal !== ALL) p.set('metal', metal);
      if (entry !== ALL) p.set('entry_type', entry);
      if (status !== ALL) p.set('status', status);
      if (from) p.set('from', new Date(`${from}T00:00:00`).toISOString());
      if (to) p.set('to', new Date(`${to}T23:59:59.999`).toISOString());
      return api(`/bullion/receptions?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const rows = q.data?.data ?? [];
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));

  const columns = [
    { key: 'no', label: t('reception.number'), title: true, render: (r) => <span className="font-medium">{r.reception_no}</span> },
    { key: 'date', label: t('reception.date'), render: (r) => shortDate(r.received_at) },
    { key: 'party', label: t('reception.supplier'), render: (r) => r.party.name },
    { key: 'metal', label: t('reception.metal'), tablet: false, wide: false, render: (r) => t(`metal.${r.metal}`) },
    { key: 'entry', label: t('reception.entryType'), tablet: false, wide: false, render: (r) => <Tone tone={r.entry_type === 'purchase' ? 'blue' : 'grey'} className={r.entry_type === 'purchase' ? '' : 'border-border bg-transparent'}>{t(`reception.entry.${r.entry_type}`)}</Tone> },
    { key: 'pieces', label: t('reception.pieces'), className: 'text-right', render: (r) => <span className="tabular-nums">{r.piece_count}</span> },
    { key: 'gross', label: t('reception.grossG'), className: 'text-right', render: (r) => <span className="tabular-nums">{r.gross_weight_g == null ? '—' : grams(r.gross_weight_g)}</span> },
    { key: 'status', label: t('setup.status'), render: (r) => <StatusBadge status={r.status} /> },
    { key: 'by', label: t('reception.receivedBy'), tablet: false, wide: false, phone: false, render: (r) => (r.received_by ? `${r.received_by.first_name} ${r.received_by.last_name}` : '—') },
    {
      key: 'print',
      label: t('reception.actions'),
      phone: false,
      className: 'text-right',
      render: (r) => (
        <Button variant="ghost" size="icon-sm" asChild aria-label={t('reception.printSlipOf', { no: r.reception_no })} onClick={(e) => e.stopPropagation()}>
          <a href={`/print/bullion/reception/${r.id}`} target="_blank" rel="noreferrer">
            <Printer />
          </a>
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.reception')}
        action={
          can(user, 'bullion', 'bullion.reception.manage') && (
            <Button onClick={() => navigate('new')}>
              <Plus /> {t('reception.new')}
            </Button>
          )
        }
      />
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={search} onChange={filter(setSearch)} placeholder={t('reception.search')} />
        <FilterSelect label={t('reception.metal')} value={metal === ALL ? '' : metal} onChange={(v) => filter(setMetal)(v || ALL)} options={['gold', 'silver'].map((v) => [v, t(`metal.${v}`)])} />
        <FilterSelect label={t('reception.entryType')} value={entry === ALL ? '' : entry} onChange={(v) => filter(setEntry)(v || ALL)} options={['purchase', 'inventory_only'].map((v) => [v, t(`reception.entry.${v}`)])} />
        <FilterSelect label={t('setup.status')} value={status === ALL ? '' : status} onChange={(v) => filter(setStatus)(v || ALL)} options={STATUSES.map((v) => [v, t(`reception.status.${v}`)])} />
        <DateRange from={from} to={to} onChange={(r) => (filter(setFrom)(r.from), setTo(r.to))} />
      </FilterBar>
      <Table columns={columns} rows={rows} loading={q.isPending} empty={t('reception.empty')} onRowClick={(r) => navigate(`/bullion/reception/${r.id}`)} rowLabel={(r) => r.reception_no} />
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
