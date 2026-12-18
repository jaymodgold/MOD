import { useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Coins, Download, Flame, Package, PackageCheck, Plus, ScanBarcode, SlidersHorizontal, Truck, Undo2, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { grams, money, pptText } from '@/lib/format';
import { PageHeader, FilterBar, SearchBox, Table } from '../setup/common';
import { download } from '../ledger/csv';
import { AdjustDialog, ReturnDialog } from './dialogs';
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

const TYPES_SHOWN = ['bar', 'scrap', 'sample'];

/**
 * Stitch summary: four totals cards and the office x metal x type table. Clicking a cell filters the
 * pieces list below to that office, metal and type; clicking it again clears the filter.
 */
function Summary({ rows, loading, f, onPick }) {
  const { t } = useTranslation();
  if (loading) return null;
  if (!rows.length) return <p className="rounded-lg border bg-card px-5 py-6 text-sm text-muted-foreground">{t('stock.noSummary')}</p>;
  const sum = (list, k) => list.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const metal = (m) => rows.filter((r) => r.metal === m);
  const pieces = sum(rows, 'pieces');
  const transit = sum(rows, 'in_transit_pieces');
  const cards = [
    [t('stock.sum.gold'), Coins, `${grams(sum(metal('gold'), 'fine_weight_g'), 2)} g`, t('stock.sum.held', { g: grams(sum(metal('gold'), 'held_fine_weight_g'), 2) })],
    [t('stock.sum.silver'), Coins, `${grams(sum(metal('silver'), 'fine_weight_g'), 2)} g`, t('stock.sum.held', { g: grams(sum(metal('silver'), 'held_fine_weight_g'), 2) })],
    [t('stock.sum.pieces'), Package, String(pieces), `${t('stock.sum.inStock', { n: pieces - transit })} · ${t('stock.sum.inTransit', { n: transit })}`],
    [t('stock.sum.cost'), Wallet, grams(sum(rows, 'cost_amount'), 2), t('stock.sum.costNote')],
  ];
  const offices = [...new Map(rows.map((r) => [r.location.id, r.location])).values()];
  const cell = (loc, m, type) => rows.find((r) => r.location.id === loc.id && r.metal === m)?.by_type?.[type];
  const active = (loc, m, type) => f.location_id === String(loc.id) && f.metal === m && f.item_type === type;
  const filtering = f.location_id !== ALL || f.metal !== ALL || f.item_type !== ALL;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, Icon, value, note]) => (
          <div key={label} className="rounded-lg border bg-card p-4 shadow-sm">
            <p className="flex items-center justify-between text-xs font-medium text-muted-foreground">
              {label} <Icon className="size-[18px]" />
            </p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
            <p className="mt-1 text-xs text-muted-foreground">{note}</p>
          </div>
        ))}
      </div>
      <section className="overflow-hidden rounded-lg border bg-card shadow-sm" aria-label={t('stock.sum.matrix')}>
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <div>
            <h2 className="text-base font-semibold">{t('stock.sum.matrix')}</h2>
            <p className="text-xs text-muted-foreground">{t('stock.sum.matrixHint')}</p>
          </div>
          {filtering && (
            <button type="button" className="text-xs font-medium text-muted-foreground underline hover:text-foreground" onClick={() => onPick({ location_id: ALL, metal: ALL, item_type: ALL })}>
              {t('stock.sum.clear')}
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">{t('stock.col.office')}</th>
                {['gold', 'silver'].flatMap((m) =>
                  TYPES_SHOWN.map((type) => (
                    <th key={`${m}${type}`} className="px-3 py-2 text-right font-medium whitespace-nowrap">
                      {t(`stock.metals.${m}`)} · {t(`stock.types.${type}`)} (g)
                    </th>
                  )),
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {offices.map((loc) => (
                <tr key={loc.id}>
                  <td className="px-4 py-2 font-medium">{loc.code}</td>
                  {['gold', 'silver'].flatMap((m) =>
                    TYPES_SHOWN.map((type) => {
                      const v = Number(cell(loc, m, type) ?? 0);
                      const on = active(loc, m, type);
                      return (
                        <td key={`${m}${type}`} className="p-1 text-right">
                          <button
                            type="button"
                            aria-pressed={on}
                            aria-label={`${loc.code} ${t(`stock.metals.${m}`)} ${t(`stock.types.${type}`)}`}
                            className={cn('w-full rounded px-2 py-1.5 text-right tabular-nums transition-colors hover:bg-secondary', on && 'bg-success-soft font-semibold')}
                            onClick={() => onPick(on ? { location_id: ALL, metal: ALL, item_type: ALL } : { location_id: String(loc.id), metal: m, item_type: type })}
                          >
                            {v ? grams(v, 2) : '—'}
                          </button>
                        </td>
                      );
                    }),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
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
  const pick = (x) => {
    setF((o) => ({ ...o, ...x }));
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
    { key: 'purity', label: t('stock.col.purity'), className: 'text-right tabular-nums', render: (r) => pptText(r.purity_pct) },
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
      <Summary rows={summary.data ?? []} loading={summary.isPending} f={f} onPick={pick} />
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

/** Finds one piece by its stock code or serial number (what a barcode scanner types, then Enter). */
async function findPiece(code) {
  const res = await api(`/bullion/stock?search=${encodeURIComponent(code)}&page_size=5`);
  const hit = (x) => [x.stock_code, x.serial_no].some((v) => v && v.toLowerCase() === code.toLowerCase());
  return res.data.find(hit) ?? (res.data.length === 1 ? res.data[0] : null);
}

export default function Inventory() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'deliveries' ? 'deliveries' : 'stock';
  const [code, setCode] = useState('');
  const [adjusting, setAdjusting] = useState(null);
  const box = useRef(null);
  const manage = can(user, 'bullion', 'bullion.stock.manage');
  const lookup = async () => {
    const c = code.trim();
    if (!c) return null;
    const piece = await findPiece(c);
    if (!piece) toast.error(t('stock.scan.notFound', { code: c }));
    return piece;
  };
  const scan = async () => {
    const piece = await lookup();
    if (piece) navigate(`/bullion/inventory/${piece.id}`);
  };
  const adjust = async () => {
    if (!code.trim()) {
      toast.info(t('stock.scan.adjustHint'));
      box.current?.focus();
      return;
    }
    const piece = await lookup();
    if (piece) setAdjusting(piece);
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('stock.title')}
        subtitle={t('stock.subtitle')}
        action={
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-56">
              <ScanBarcode className="pointer-events-none absolute top-1/2 left-2.5 size-[18px] -translate-y-1/2 text-muted-foreground" />
              <Input ref={box} value={code} className="pl-9" placeholder={t('stock.scan.placeholder')} aria-label={t('stock.scan.placeholder')} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), scan())} />
            </div>
            {manage && (
              <>
                <Button variant="outline" onClick={adjust}>
                  <SlidersHorizontal /> {t('stock.adjustStock')}
                </Button>
                <Button asChild>
                  <Link to="/bullion/transfers/new">
                    <Plus /> {t('transfer.new')}
                  </Link>
                </Button>
              </>
            )}
          </div>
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
      {adjusting && <AdjustDialog stock={adjusting} onClose={() => (setAdjusting(null), setCode(''))} />}
    </div>
  );
}
