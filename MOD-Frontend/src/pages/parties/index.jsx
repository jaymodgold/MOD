import { useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FilterSelect } from '@/components/filters';
import { Tone } from '@/components/tone';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, money } from '@/lib/format';
import { FilterBar, PageHeader, SearchBox, Table } from '../setup/common';
import { NewPartyPanel } from './form';
import { ApprovalBadge, Signed } from './parts';
import { entries, LEDGER_PERM, seesSuppliers } from './helpers';

// Suppliers & customers from the Stitch design ("MOD Gold — Suppliers & customers").
// Balances come from this module's ledger (positive: they owe us), one line per currency.

const ALL = 'all';
const PAGE = 50;

export default function Parties() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const navigate = useNavigate();
  // /parties/new shows the list with the New panel over it; the panel stays mounted while it closes.
  const isNewRoute = useLocation().pathname.endsWith('/parties/new');
  const opens = useRef(0);
  const wasOpen = useRef(false);
  if (isNewRoute && !wasOpen.current) opens.current += 1;
  wasOpen.current = isNewRoute;
  const suppliers = seesSuppliers(user);
  const [type, setType] = useState(ALL);
  const [search, setSearch] = useState('');
  const [entity, setEntity] = useState(ALL);
  const [agent, setAgent] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [page, setPage] = useState(1);
  const filter = (set) => (v) => (set(v), setPage(1));

  const agents = useQuery({ queryKey: ['agents', 'all'], queryFn: async () => (await api('/agents?page_size=200')).data, enabled: can(user, module, 'agents.view') });
  const q = useQuery({
    queryKey: ['parties', 'list', { type, search, entity, agent, status, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ status, page: String(page), page_size: String(PAGE) });
      if (type !== ALL) p.set('party_type', type);
      if (search) p.set('search', search);
      if (entity !== ALL) p.set('entity_type', entity);
      if (agent !== ALL) p.set('agent_id', agent);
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
    { key: 'code', label: t('parties.code'), tablet: false, render: (p) => <span className="text-muted-foreground">{p.party_code}</span> },
    { key: 'name', label: t('parties.name'), title: true, render: (p) => <span className="font-medium">{p.name}</span> },
    { key: 'type', label: t('parties.typeCol'), render: (p) => <Tone tone={{ supplier: 'blue', customer: 'violet', both: 'amber' }[p.party_type]}>{t(`parties.type.${p.party_type}`)}</Tone> },
    { key: 'entity', label: t('parties.entityCol'), tablet: false, phone: false, render: (p) => t(`parties.entity.${p.entity_type}`) },
    { key: 'phone', label: t('offices.phone'), tablet: false, render: (p) => p.phone ?? '—' },
    { key: 'city', label: t('offices.city'), render: (p) => p.city ?? '—' },
    { key: 'agent', label: t('parties.agent'), tablet: false, phone: false, render: (p) => p.agent?.name ?? '—' },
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
            <Button onClick={() => navigate(`/${module}/parties/new`)}>
              <Plus /> {t('parties.newShort')}
            </Button>
          )
        }
      />
      {suppliers && (
        <Tabs value={type} onValueChange={filter(setType)}>
          <TabsList>
            {[ALL, 'supplier', 'customer'].map((v) => (
              <TabsTrigger key={v} value={v}>
                {t(`parties.tab.${v}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-xs" value={search} onChange={filter(setSearch)} placeholder={t('parties.search')} />
        <FilterSelect label={t('parties.entityCol')} value={entity === ALL ? '' : entity} onChange={(v) => filter(setEntity)(v || ALL)} options={['company', 'individual'].map((v) => [v, t(`parties.entity.${v}`)])} />
        {agents.data && <FilterSelect label={t('parties.agent')} value={agent === ALL ? '' : agent} onChange={(v) => filter(setAgent)(v || ALL)} options={agents.data.map((a) => [a.id, a.name])} />}
        <FilterSelect label={t('setup.status')} value={status === ALL ? '' : status} onChange={(v) => filter(setStatus)(v || ALL)} options={['active', 'inactive'].map((v) => [v, t(`setup.${v}`)])} />
      </FilterBar>
      <Table
        columns={columns}
        rows={rows}
        loading={q.isPending}
        empty={t('parties.empty')}
        onRowClick={(p) => navigate(`/${module}/parties/${p.id}`)}
        rowLabel={(p) => p.name}
      />
      {opens.current > 0 && <NewPartyPanel key={opens.current} open={isNewRoute} />}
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
