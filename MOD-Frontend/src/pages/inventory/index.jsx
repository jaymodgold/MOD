import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Download, Flame, PackageCheck, Plus, Truck, Undo2 } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, money } from '@/lib/format';
import { PageHeader, FilterBar, SearchBox, Table } from '../setup/common';
import { download } from '../ledger/csv';
import { ReturnDialog } from './dialogs';
import { StockStatus } from './parts';
import { refinable } from '../refining/rules';
import { ALL, METALS, OWNERSHIP, START_FILTERS, STATUSES, TYPES, deliverable, listUrl, returnable, stockCsv, tickable } from './stock';
import { Deliveries } from '../deliveries/list';

// Inventory (Stitch "MOD Gold — Inventory"): tiles per office and metal, the pieces list with
// filters, ticks on held pieces to return them to their owners, and a CSV of the filtered list.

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

function Tile({ label, value, sub }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-semibold tabular-nums">{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function Summary({ rows, loading }) {
  const { t } = useTranslation();
  if (loading) return null;
  if (!rows.length) return <p className="rounded-lg border bg-card px-5 py-6 text-sm text-muted-foreground">{t('stock.noSummary')}</p>;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map((r) => (
        <section key={`${r.location.id}-${r.metal}`} aria-label={`${r.location.code} ${t(`stock.metals.${r.metal}`)}`} className="space-y-3 rounded-lg border bg-card p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">
              {r.location.code} · {t(`stock.metals.${r.metal}`)}
            </h2>
            <span className="text-xs text-muted-foreground">{t('stock.tile.pieces', { count: r.pieces })}</span>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Tile label={t('stock.tile.fine')} value={`${grams(r.fine_weight_g)} g`} />
            <Tile label={t('stock.tile.held')} value={`${grams(r.held_fine_weight_g)} g`} />
            <Tile label={t('stock.tile.transit')} value={`${grams(r.in_transit_fine_weight_g)} g`} />
            <Tile label={t('stock.tile.cost')} value={grams(r.cost_amount, 2)} />
          </div>
        </section>
      ))}
    </div>
  );
}

async function allPieces(f) {
  const out = [];
  for (let page = 1; ; page += 1) {
    const res = await api(listUrl(f, page, 200));
    out.push(...res.data);
    if (out.length >= res.total || !res.data.length) return out;
  }
}

function StockTab() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [f, setF] = useState(START_FILTERS);
  const [page, setPage] = useState(1);
  const [ticked, setTicked] = useState(() => new Map());
  const [returning, setReturning] = useState(false);
  const [exporting, setExporting] = useState(false);
  const manage = can(user, 'bullion', 'bullion.stock.manage');
  const allOffices = user?.access?.bullion?.scope?.type === 'all';
  const summary = useQuery({ queryKey: ['stock', 'summary'], queryFn: async () => (await api('/bullion/stock/summary')).data });
  const list = useQuery({ queryKey: ['stock', 'list', f, page], queryFn: () => api(listUrl(f, page, PAGE)) });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  const rows = list.data?.data ?? [];
  const total = list.data?.total ?? 0;
  const set = (k) => (v) => {
    setF((o) => ({ ...o, [k]: v }));
    setPage(1);
    setTicked(new Map());
  };
  const toggle = (r) =>
    setTicked((m) => {
      const n = new Map(m);
      if (n.has(r.id)) n.delete(r.id);
      else n.set(r.id, r);
      return n;
    });
  const pageTickable = rows.filter(tickable);
  const allTicked = pageTickable.length > 0 && pageTickable.every((r) => ticked.has(r.id));
  const tickAll = () => setTicked(allTicked ? new Map() : new Map(pageTickable.map((r) => [r.id, r])));
  const picked = [...ticked.values()];
  const canReturn = picked.length > 0 && picked.every(returnable);
  const oneOffice = picked.length > 0 && picked.every((r) => r.location.id === picked[0].location.id);
  const canRefine = can(user, 'bullion', 'bullion.process.manage') && oneOffice && picked.every((r) => refinable(r) && r.metal === picked[0].metal);
  const exportCsv = async () => {
    setExporting(true);
    try {
      download('inventory.csv', stockCsv(await allPieces(f)));
    } finally {
      setExporting(false);
    }
  };
  const opts = (list, ns) => list.map((v) => [v, t(`stock.${ns}.${v}`)]);
  const columns = [
    ...(manage && pageTickable.length
      ? [
          {
            key: 'tick',
            phone: false,
            label: <Checkbox aria-label={t('stock.selectAll')} checked={allTicked} onCheckedChange={tickAll} />,
            className: 'w-10',
            render: (r) =>
              tickable(r) ? (
                <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  <Checkbox aria-label={t('stock.select', { code: r.stock_code })} checked={ticked.has(r.id)} onCheckedChange={() => toggle(r)} />
                </span>
              ) : null,
          },
        ]
      : []),
    { key: 'code', title: true, label: t('stock.col.code'), render: (r) => <span className="font-medium">{r.stock_code}</span> },
    { key: 'metal', label: t('stock.col.metal'), render: (r) => `${t(`stock.metals.${r.metal}`)} · ${t(`stock.types.${r.item_type}`)}` },
    { key: 'serial', label: t('stock.col.serial'), tablet: false, wide: false, render: (r) => r.serial_no ?? '—' },
    { key: 'office', label: t('stock.col.office'), render: (r) => r.location.code },
    { key: 'owner', label: t('stock.col.owner'), render: (r) => r.owner?.name ?? t('stock.company') },
    { key: 'gross', label: t('stock.col.gross'), tablet: false, wide: false, className: 'text-right tabular-nums', render: (r) => grams(r.gross_weight_g) },
    { key: 'purity', label: t('stock.col.purity'), className: 'text-right tabular-nums', render: (r) => r.purity_pct ?? '—' },
    { key: 'fine', label: t('stock.col.fine'), className: 'text-right tabular-nums', render: (r) => grams(r.fine_weight_g) },
    { key: 'cost', label: t('stock.col.cost'), tablet: false, wide: false, className: 'text-right tabular-nums', render: (r) => (r.cost_amount != null ? money(r.cost_amount, r.cost_currency_code) : '—') },
    { key: 'status', label: t('stock.col.status'), render: (r) => <StockStatus status={r.status} /> },
  ];
  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <Button variant="outline" onClick={exportCsv} disabled={exporting}>
          <Download /> {t('stock.exportCsv')}
        </Button>
      </div>
      <Summary rows={summary.data ?? []} loading={summary.isPending} />
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={f.search} onChange={set('search')} placeholder={t('stock.search')} />
        <Filter label={t('stock.metal')} value={f.metal} onChange={set('metal')} options={opts(METALS, 'metals')} />
        <Filter label={t('stock.status')} value={f.status} onChange={set('status')} options={opts(STATUSES, 'statuses')} />
        <Filter label={t('stock.type')} value={f.item_type} onChange={set('item_type')} options={opts(TYPES, 'types')} />
        <Filter label={t('stock.ownership')} value={f.ownership} onChange={set('ownership')} options={opts(OWNERSHIP, 'owners')} />
        {allOffices && <Filter label={t('stock.office')} value={f.location_id} onChange={set('location_id')} options={(offices.data ?? []).map((o) => [String(o.id), o.code])} />}
      </FilterBar>
      {manage && ticked.size > 0 && (
        <div className="flex items-center justify-between rounded-lg border bg-muted/50 px-4 py-2 text-sm">
          <span>{t('stock.selected', { count: ticked.size })}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={!oneOffice} title={oneOffice ? undefined : t('stock.oneOffice')} onClick={() => navigate('/bullion/transfers/new', { state: { pieces: picked } })}>
              <Truck /> {t('stock.transfer')}
            </Button>
            {deliverable(picked) && (
              <Button size="sm" variant="outline" onClick={() => navigate('/bullion/deliveries/new', { state: { pieces: picked } })}>
                <PackageCheck /> {t('delivery.deliver')}
              </Button>
            )}
            {canRefine && (
              <Button size="sm" variant="outline" onClick={() => navigate('/bullion/refining/new', { state: { pieces: picked } })}>
                <Flame /> {t('stock.toRefining')}
              </Button>
            )}
            {canReturn && (
              <Button size="sm" onClick={() => setReturning(true)}>
                <Undo2 /> {t('stock.returnToOwner')}
              </Button>
            )}
          </div>
        </div>
      )}
      <Table columns={columns} rows={rows} loading={list.isPending} empty={t('stock.empty')} rowLabel={(r) => r.stock_code} onRowClick={(r) => navigate(`/bullion/inventory/${r.id}`)} />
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
      {returning && <ReturnDialog ids={[...ticked.keys()]} onClose={() => setReturning(false)} onDone={() => setTicked(new Map())} />}
    </div>
  );
}

export default function Inventory() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'deliveries' ? 'deliveries' : 'stock';
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('stock.title')}
        subtitle={t('stock.subtitle')}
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
      <Tabs value={tab} onValueChange={(v) => setParams(v === 'stock' ? {} : { tab: v })}>
        <TabsList>
          <TabsTrigger value="stock">{t('delivery.stockTab')}</TabsTrigger>
          <TabsTrigger value="deliveries">{t('delivery.title')}</TabsTrigger>
        </TabsList>
        <TabsContent value="stock" className="pt-4">
          <StockTab />
        </TabsContent>
        <TabsContent value="deliveries" className="pt-4">
          <Deliveries />
        </TabsContent>
      </Tabs>
    </div>
  );
}
