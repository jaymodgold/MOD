import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { grams, longDate } from '@/lib/format';
import { PageHeader, Table } from '../setup/common';
import { JobStatus } from './parts';
import { STATUSES, TYPES, canManage } from './rules';

// Refining jobs (Stitch "MOD Gold — Refining jobs"): melting, refining and silver separation,
// filtered by type, status and office; input, output and loss in fine grams.

const ALL = 'all';
const PAGE = 50;

function Filter({ label, value, onChange, options }) {
  const { t } = useTranslation();
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger className="w-full sm:w-48" aria-label={label}>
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

const g = (v) => (v == null ? '—' : grams(v));

export default function Refining() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [f, setF] = useState({ process_type: ALL, status: ALL, location_id: ALL });
  const [page, setPage] = useState(1);
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const q = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
  for (const [k, v] of Object.entries(f)) if (v !== ALL) q.set(k, v);
  const list = useQuery({ queryKey: ['processes', f, page], queryFn: () => api(`/bullion/processes?${q}`) });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  const set = (k) => (v) => {
    setF((o) => ({ ...o, [k]: v }));
    setPage(1);
  };
  const rows = list.data?.data ?? [];
  const total = list.data?.total ?? 0;
  const columns = [
    { key: 'no', title: true, label: t('refining.col.no'), render: (r) => <span className="font-medium">{r.process_no}</span> },
    { key: 'type', label: t('refining.col.type'), render: (r) => t(`refining.types.${r.process_type}`) },
    { key: 'office', label: t('refining.col.office'), render: (r) => r.location.code },
    { key: 'refinery', label: t('refining.col.refinery'), tablet: false, wide: false, render: (r) => r.refinery?.name ?? t('refining.inHouse') },
    { key: 'started', label: t('refining.col.started'), tablet: false, wide: false, render: (r) => longDate(r.started_at) },
    { key: 'input', label: t('refining.col.input'), className: 'text-right tabular-nums', render: (r) => g(r.input_fine_weight_g) },
    { key: 'output', label: t('refining.col.output'), className: 'text-right tabular-nums', render: (r) => g(r.output_fine_weight_g) },
    { key: 'loss', label: t('refining.col.loss'), className: 'text-right tabular-nums', render: (r) => g(r.loss_fine_weight_g) },
    { key: 'silver', label: t('refining.col.silver'), tablet: false, wide: false, className: 'text-right tabular-nums', render: (r) => g(r.silver_output_fine_g) },
    { key: 'status', label: t('refining.col.status'), render: (r) => <JobStatus status={r.status} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('refining.title')}
        subtitle={t('refining.subtitle')}
        action={
          canManage(user) && (
            <Button asChild>
              <Link to="/bullion/refining/new">
                <Plus /> {t('refining.new')}
              </Link>
            </Button>
          )
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <Filter label={t('refining.type')} value={f.process_type} onChange={set('process_type')} options={TYPES.map((x) => [x, t(`refining.types.${x}`)])} />
        <Filter label={t('refining.status')} value={f.status} onChange={set('status')} options={STATUSES.map((x) => [x, t(`refining.statuses.${x}`)])} />
        {allOffices && <Filter label={t('refining.office')} value={f.location_id} onChange={set('location_id')} options={(offices.data ?? []).map((o) => [String(o.id), o.code])} />}
      </div>
      <Table columns={columns} rows={rows} loading={list.isPending} empty={t('refining.empty')} rowLabel={(r) => r.process_no} onRowClick={(r) => navigate(`/bullion/refining/${r.id}`)} />
      {total > PAGE && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{t('stock.showing', { from: (page - 1) * PAGE + 1, to: Math.min(page * PAGE, total), total })}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
              {t('stock.prev')}
            </Button>
            <Button variant="outline" size="sm" disabled={page * PAGE >= total} onClick={() => setPage((p) => p + 1)}>
              {t('stock.next')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
