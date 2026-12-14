import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, money } from '@/lib/format';
import { PageHeader, SearchBox, Table } from '../setup/common';
import { ApprovalBadge, Signed } from './parts';
import { Segmented } from '../rates/chart';
import { entries, LEDGER_PERM, seesSuppliers } from './helpers';

// Suppliers & customers from the Stitch design ("MOD Gold — Suppliers & customers").
// Balances come from this module's ledger (positive: they owe us), one line per currency.

const ALL = 'all';
const PAGE = 50;

function FilterSelect({ label, value, onChange, options }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-full sm:w-48" aria-label={label}>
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

export default function Parties() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const navigate = useNavigate();
  const suppliers = seesSuppliers(user);
  const [type, setType] = useState(ALL);
  const [search, setSearch] = useState('');
  const [entity, setEntity] = useState(ALL);
  const [agent, setAgent] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [approval, setApproval] = useState(ALL);
  const [page, setPage] = useState(1);
  const filter = (set) => (v) => (set(v), setPage(1));

  const agents = useQuery({ queryKey: ['agents', 'all'], queryFn: async () => (await api('/agents?page_size=200')).data, enabled: can(user, module, 'agents.view') });
  const q = useQuery({
    queryKey: ['parties', 'list', { type, search, entity, agent, status, approval, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ status, page: String(page), page_size: String(PAGE) });
      if (type !== ALL) p.set('party_type', type);
      if (search) p.set('search', search);
      if (entity !== ALL) p.set('entity_type', entity);
      if (agent !== ALL) p.set('agent_id', agent);
      if (approval !== ALL) p.set('approval_status', approval);
      return api(`/parties?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const rows = q.data?.data ?? [];
  const showBalances = can(user, module, LEDGER_PERM[module]);
  const ids = rows.map((r) => r.id).join(',');
  const bal = useQuery({
    queryKey: ['parties', 'balances', module, ids],
    queryFn: async () => {
      const res = await api(`/${module}/ledger/balances?kind=party&page_size=200&ids=${ids}`);
      return Object.fromEntries(res.data.map((b) => [b.id, b]));
    },
    enabled: showBalances && rows.length > 0,
  });
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));

  const columns = [
    { key: 'code', label: t('parties.code'), tablet: false, render: (p) => <span className="font-medium">{p.party_code}</span> },
    { key: 'name', label: t('parties.name'), title: true, render: (p) => p.name },
    { key: 'type', label: t('parties.typeCol'), render: (p) => t(`parties.type.${p.party_type}`) },
    { key: 'entity', label: t('parties.entityCol'), tablet: false, phone: false, render: (p) => t(`parties.entity.${p.entity_type}`) },
    { key: 'phone', label: t('offices.phone'), tablet: false, render: (p) => p.phone ?? '—' },
    { key: 'city', label: t('offices.city'), render: (p) => p.city ?? '—' },
    { key: 'agent', label: t('parties.agent'), tablet: false, phone: false, render: (p) => p.agent?.name ?? t('parties.direct') },
    ...(showBalances
      ? [
          {
            key: 'money',
            label: t('parties.moneyBalance'),
            className: 'text-right',
            render: (p) => {
              const m = entries(bal.data?.[p.id]?.money);
              return m.length ? m.map(([c, v]) => <Signed key={c} value={v}><span className="block">{money(v, c)}</span></Signed>) : <span className="text-muted-foreground">—</span>;
            },
          },
          {
            key: 'gold',
            label: t('parties.goldBalance'),
            className: 'text-right',
            render: (p) => {
              const g = bal.data?.[p.id]?.metal?.gold;
              return g == null ? <span className="text-muted-foreground">—</span> : <Signed value={Number(g)}>{grams(g)} g</Signed>;
            },
          },
        ]
      : []),
    { key: 'status', label: t('setup.status'), render: (p) => <ApprovalBadge party={p} /> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('nav.parties')}
        action={
          can(user, module, 'parties.manage') && (
            <Button onClick={() => navigate('new')}>
              <Plus /> {t('parties.newShort')}
            </Button>
          )
        }
      />
      {suppliers && (
        <Segmented
          label={t('parties.typeCol')}
          value={type}
          onChange={filter(setType)}
          options={[ALL, 'supplier', 'customer'].map((v) => ({ value: v, label: t(`parties.tab.${v}`) }))}
        />
      )}
      <div className="flex flex-col flex-wrap gap-3 sm:flex-row">
        <SearchBox value={search} onChange={filter(setSearch)} placeholder={t('parties.search')} />
        <FilterSelect
          label={t('parties.entityCol')}
          value={entity}
          onChange={filter(setEntity)}
          options={[{ value: ALL, label: t('parties.allEntities') }, ...['company', 'individual'].map((v) => ({ value: v, label: t(`parties.entity.${v}`) }))]}
        />
        {agents.data && (
          <FilterSelect
            label={t('parties.agent')}
            value={agent}
            onChange={filter(setAgent)}
            options={[{ value: ALL, label: t('parties.allAgents') }, ...agents.data.map((a) => ({ value: String(a.id), label: a.name }))]}
          />
        )}
        <FilterSelect
          label={t('setup.status')}
          value={status}
          onChange={filter(setStatus)}
          options={[ALL, 'active', 'inactive'].map((v) => ({ value: v, label: v === ALL ? t('setup.allStatuses') : t(`setup.${v}`) }))}
        />
        <FilterSelect
          label={t('parties.approvalFilter')}
          value={approval}
          onChange={filter(setApproval)}
          options={[ALL, 'approved', 'pending', 'rejected'].map((v) => ({ value: v, label: v === ALL ? t('parties.anyApproval') : t(`parties.approval.${v}`) }))}
        />
      </div>
      <Table
        columns={columns}
        rows={rows}
        loading={q.isPending}
        empty={t('parties.empty')}
        onRowClick={(p) => navigate(`/${module}/parties/${p.id}`)}
        rowLabel={(p) => p.name}
      />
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
