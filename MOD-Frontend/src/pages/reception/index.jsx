import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams } from '@/lib/format';
import { PageHeader, SearchBox, Table } from '../setup/common';
import { StatusBadge } from './parts';

// Receptions from the Stitch design ("MOD Gold — Receptions"): newest first, pages of 50.

const ALL = 'all';
const PAGE = 50;
const STATUSES = ['received', 'in_lab', 'tested', 'invoiced', 'closed', 'cancelled', 'returned'];
const fmtDate = (v) => new Date(v).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });

function Filter({ label, value, onChange, options }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full sm:w-44" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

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
    { key: 'date', label: t('reception.date'), render: (r) => fmtDate(r.received_at) },
    { key: 'party', label: t('reception.supplier'), render: (r) => r.party.name },
    { key: 'metal', label: t('reception.metal'), tablet: false, render: (r) => t(`metal.${r.metal}`) },
    { key: 'entry', label: t('reception.entryType'), tablet: false, render: (r) => t(`reception.entry.${r.entry_type}`) },
    { key: 'pieces', label: t('reception.pieces'), className: 'text-right', render: (r) => <span className="tabular-nums">{r.piece_count}</span> },
    { key: 'gross', label: t('reception.grossG'), className: 'text-right', render: (r) => <span className="tabular-nums">{r.gross_weight_g == null ? '—' : grams(r.gross_weight_g)}</span> },
    { key: 'status', label: t('setup.status'), render: (r) => <StatusBadge status={r.status} /> },
    { key: 'by', label: t('reception.receivedBy'), tablet: false, phone: false, render: (r) => (r.received_by ? `${r.received_by.first_name} ${r.received_by.last_name}` : '—') },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.reception')}
        subtitle={t('reception.subtitle')}
        action={
          can(user, 'bullion', 'bullion.reception.manage') && (
            <Button onClick={() => navigate('new')}>
              <Plus /> {t('reception.new')}
            </Button>
          )
        }
      />
      <div className="flex flex-col flex-wrap gap-3 sm:flex-row sm:items-end">
        <SearchBox value={search} onChange={filter(setSearch)} placeholder={t('reception.search')} />
        <Filter label={t('reception.metal')} value={metal} onChange={filter(setMetal)} options={[ALL, 'gold', 'silver'].map((v) => ({ value: v, label: v === ALL ? t('reception.allMetals') : t(`metal.${v}`) }))} />
        <Filter label={t('reception.entryType')} value={entry} onChange={filter(setEntry)} options={[ALL, 'purchase', 'inventory_only'].map((v) => ({ value: v, label: v === ALL ? t('reception.allEntries') : t(`reception.entry.${v}`) }))} />
        <Filter label={t('setup.status')} value={status} onChange={filter(setStatus)} options={[ALL, ...STATUSES].map((v) => ({ value: v, label: v === ALL ? t('setup.allStatuses') : t(`reception.status.${v}`) }))} />
        <div className="grid grid-cols-2 gap-3 sm:flex">
          <Input type="date" aria-label={t('parties.from')} value={from} max={to || undefined} onChange={(e) => filter(setFrom)(e.target.value)} className="sm:w-40" />
          <Input type="date" aria-label={t('parties.to')} value={to} min={from || undefined} onChange={(e) => filter(setTo)(e.target.value)} className="sm:w-40" />
        </div>
      </div>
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
