import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus, Printer } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { dateTime, grams } from '@/lib/format';
import { cn } from '@/lib/utils';
import { PageHeader, Table } from '../setup/common';
import { TransferState } from './parts';
import { difference, noteHref } from './rules';

// Transfers (Stitch "MOD Gold — Transfers"): incoming, outgoing or all, filtered by state; one
// line per piece. After sending, a banner offers the delivery note of that batch.

const ALL = 'all';
const PAGE = 50;
const STATES = ['waiting_approval', 'in_transit', 'received', 'cancelled'];

export default function Transfers() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const sent = useLocation().state?.sent ?? [];
  const [direction, setDirection] = useState('incoming');
  const [state, setState] = useState(ALL);
  const [page, setPage] = useState(1);
  const q = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
  if (direction !== ALL) q.set('direction', direction);
  if (state !== ALL) q.set('state', state);
  const list = useQuery({ queryKey: ['stock', 'transfers', direction, state, page], queryFn: () => api(`/bullion/stock/transfers?${q}`) });
  const rows = list.data?.data ?? [];
  const total = list.data?.total ?? 0;
  const columns = [
    { key: 'piece', title: true, label: t('transfer.col.piece'), render: (r) => <span className="font-medium">{r.stock.stock_code}</span> },
    { key: 'metal', label: t('transfer.col.metal'), tablet: false, render: (r) => `${t(`stock.metals.${r.stock.metal}`)} · ${t(`stock.types.${r.stock.item_type}`)}` },
    { key: 'route', label: t('transfer.col.route'), render: (r) => `${r.from.code} → ${r.to.code}` },
    { key: 'carrier', label: t('transfer.col.carrier'), tablet: false, render: (r) => r.carrier?.name ?? '—' },
    { key: 'date', label: t('transfer.col.date'), tablet: false, render: (r) => dateTime(r.moved_at) },
    { key: 'sent', label: t('transfer.col.sent'), className: 'text-right tabular-nums', render: (r) => grams(r.weight_g) },
    { key: 'received', label: t('transfer.col.received'), className: 'text-right tabular-nums', render: (r) => (r.received_weight_g == null ? '—' : grams(r.received_weight_g)) },
    {
      key: 'diff',
      label: t('transfer.col.diff'),
      className: 'text-right tabular-nums',
      render: (r) => {
        const d = difference(r);
        return d == null ? '—' : <span className={cn(d < 0 && 'text-destructive')}>{grams(d)}</span>;
      },
    },
    { key: 'status', label: t('transfer.col.state'), render: (r) => <TransferState state={r.state} /> },
  ];
  const pick = (fn) => (v) => {
    fn(v);
    setPage(1);
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('transfer.title')}
        subtitle={t('transfer.subtitle')}
        action={
          can(user, 'bullion', 'bullion.stock.manage') && (
            <Button asChild>
              <Link to="/bullion/transfers/new">
                <Plus /> {t('transfer.new')}
              </Link>
            </Button>
          )
        }
      />
      {sent.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/50 px-4 py-2 text-sm">
          <span>{t('transfer.sentBanner', { count: sent.length })}</span>
          <Button size="sm" variant="outline" asChild>
            <Link to={noteHref(sent)} target="_blank" rel="noreferrer">
              <Printer /> {t('transfer.printNote')}
            </Link>
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={direction} onValueChange={pick(setDirection)}>
          <TabsList>
            {['incoming', 'outgoing', ALL].map((d) => (
              <TabsTrigger key={d} value={d}>
                {t(`transfer.tabs.${d}`)}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <Select value={state} onValueChange={(v) => v && pick(setState)(v)}>
          <SelectTrigger className="w-full sm:w-48" aria-label={t('transfer.state')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('invoices.allOf', { what: t('transfer.state') })}</SelectItem>
            {STATES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`transfer.states.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Table columns={columns} rows={rows} loading={list.isPending} empty={t('transfer.empty')} rowLabel={(r) => `${r.stock.stock_code} ${r.from.code} ${r.to.code}`} onRowClick={(r) => navigate(`/bullion/transfers/${r.id}`)} />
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
