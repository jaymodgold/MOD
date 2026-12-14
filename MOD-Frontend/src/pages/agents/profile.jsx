import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { ActiveBadge, Table } from '../setup/common';
import { ApprovalBadge } from '../parties/parts';
import { LEDGER_PERM } from '../parties/helpers';
import { Ledger } from '../parties/profile';
import { AgentForm, Unpaid } from './index';

// Agent profile: unpaid commission, details, commission ledger (money only) and the
// suppliers/customers linked to the agent.

const day = (d) => d.toISOString().slice(0, 10);

function Details({ a }) {
  const { t } = useTranslation();
  const n = (v) => (v == null ? null : Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 }));
  const rows = [
    ['offices.phone', a.phone],
    ['offices.email', a.email],
    ['offices.address', a.address],
    ['agents.perGram', n(a.commission_per_gram)],
    ['agents.perInvoice', n(a.commission_per_invoice)],
    ['agents.currency', a.commission_currency],
  ];
  return (
    <dl className="grid gap-x-8 gap-y-4 rounded-xl border bg-card p-5 sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt className="text-sm text-muted-foreground">{t(k)}</dt>
          <dd className="font-medium">{v || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

function Linked({ id, module }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['parties', 'byAgent', id], queryFn: async () => (await api(`/parties?status=all&agent_id=${id}&page_size=200`)).data });
  const columns = [
    { key: 'code', label: t('parties.code'), render: (p) => <span className="font-medium">{p.party_code}</span> },
    { key: 'name', label: t('parties.name'), title: true, render: (p) => p.name },
    { key: 'type', label: t('parties.typeCol'), render: (p) => t(`parties.type.${p.party_type}`) },
    { key: 'city', label: t('offices.city'), tablet: false, render: (p) => p.city ?? '—' },
    { key: 'status', label: t('setup.status'), render: (p) => <ApprovalBadge party={p} /> },
  ];
  return <Table columns={columns} rows={q.data ?? []} loading={q.isPending} empty={t('agents.noLinked')} onRowClick={(p) => navigate(`/${module}/parties/${p.id}`)} rowLabel={(p) => p.name} />;
}

export default function AgentProfile() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module, id } = useParams();
  const [edit, setEdit] = useState(null);
  const [from, setFrom] = useState(() => day(new Date(Date.now() - 30 * 86_400_000)));
  const [to, setTo] = useState(() => day(new Date()));
  const ledger = can(user, module, LEDGER_PERM[module]);
  const a = useQuery({ queryKey: ['agents', 'one', id], queryFn: async () => (await api(`/agents/${id}`)).data });
  const now = useQuery({
    queryKey: ['agents', 'statement', module, id, 'now'],
    queryFn: async () => (await api(`/${module}/ledger/statement?agent_id=${id}`)).data,
    enabled: ledger,
  });
  const period = useQuery({
    queryKey: ['agents', 'statement', module, id, from, to],
    queryFn: async () => {
      const q = new URLSearchParams({ agent_id: id, from: new Date(`${from}T00:00:00`).toISOString(), to: new Date(`${to}T23:59:59.999`).toISOString() });
      return (await api(`/${module}/ledger/statement?${q}`)).data;
    },
    enabled: ledger && !!from && !!to,
  });

  const back = (
    <Link to={`/${module}/agents`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
      <ArrowLeft className="size-4" /> {t('nav.agents')}
    </Link>
  );
  if (a.isPending) return <Skeleton className="h-40" />;
  if (a.isError) {
    return (
      <div className="space-y-4">
        {back}
        <p className="text-muted-foreground">{t('agents.notFound')}</p>
      </div>
    );
  }
  const agent = a.data;
  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{agent.name}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-mono text-muted-foreground">{agent.agent_code}</span>
            <ActiveBadge active={agent.is_active} />
          </div>
        </div>
        {can(user, module, 'agents.manage') && (
          <Button variant="outline" onClick={() => setEdit(agent)}>
            <Pencil /> {t('parties.editShort')}
          </Button>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {ledger && (
          <div className="space-y-1 rounded-xl border bg-card p-4 shadow-xs">
            <p className="text-sm text-muted-foreground">{t('agents.unpaid')}</p>
            <div className="text-xl font-semibold">{now.isPending ? <Skeleton className="h-7 w-32" /> : <Unpaid money={now.data?.closing?.money} />}</div>
          </div>
        )}
        <div className="space-y-1 rounded-xl border bg-card p-4 shadow-xs">
          <p className="text-sm text-muted-foreground">{t('agents.linked')}</p>
          <div className="text-xl font-semibold tabular-nums">{agent.party_count}</div>
        </div>
      </div>
      <Tabs defaultValue={ledger ? 'ledger' : 'details'}>
        <TabsList>
          <TabsTrigger value="details">{t('parties.details')}</TabsTrigger>
          {ledger && <TabsTrigger value="ledger">{t('parties.ledger')}</TabsTrigger>}
          <TabsTrigger value="linked">{t('agents.linkedTab')}</TabsTrigger>
        </TabsList>
        <TabsContent value="details" className="pt-4">
          <Details a={agent} />
        </TabsContent>
        {ledger && (
          <TabsContent value="ledger" className="pt-4">
            <Ledger rows={period.data?.rows ?? []} loading={period.isPending} from={from} to={to} setFrom={setFrom} setTo={setTo} noMetal />
          </TabsContent>
        )}
        <TabsContent value="linked" className="pt-4">
          <Linked id={id} module={module} />
        </TabsContent>
      </Tabs>
      <AgentForm agent={edit} onClose={() => setEdit(null)} />
    </div>
  );
}
