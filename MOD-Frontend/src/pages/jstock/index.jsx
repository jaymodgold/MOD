import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { LayoutGrid, Plus, Printer, Rows3, SquareStack } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, money } from '@/lib/format';
import { PageHeader, FilterBar, SearchBox, Table } from '../setup/common';
import { JStockStatus, Photo } from './parts';
import { ALL, METALS, START, STATUSES, avgCost, listUrl, tagsUrl, todaysPrice, weightTotals } from './rules';
import { AddOneDialog } from './add-one';

// Jewellery stock (Stitch "MOD Gold — Jewellery stock (photos)" and "Jewellery weight stock"):
// tab "Tagged pieces" as a photo grid or a table, with today's price; tab "By weight" with the
// weight lots per office, category and karat, totals and average cost. A row opens the record.

const PAGE = 48;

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

function useLists() {
  const { user } = useAuth();
  const allOffices = user?.access?.jewellery?.scope?.type === 'all';
  const categories = useQuery({ queryKey: ['jewellery', 'categories', 'all'], queryFn: async () => (await api('/jewellery/categories?page_size=200')).data });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  return { allOffices, categories: categories.data ?? [], offices: offices.data ?? [] };
}

function Filters({ f, set, lists, tracking, purities }) {
  const { t } = useTranslation();
  const cats = lists.categories.filter((c) => c.tracking_type === tracking);
  return (
    <FilterBar>
      <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={f.search} onChange={set('search')} placeholder={t(tracking === 'tagged' ? 'jstock.searchTagged' : 'jstock.searchWeight')} />
      <Filter label={t('jstock.category')} value={f.category_id} onChange={set('category_id')} options={cats.map((c) => [String(c.id), c.name])} />
      <Filter label={t('jstock.karat')} value={f.purity_name} onChange={set('purity_name')} options={purities.map((p) => [p, p])} />
      <Filter label={t('jstock.metal')} value={f.metal} onChange={set('metal')} options={METALS.map((m) => [m, t(`jstock.metals.${m}`)])} />
      {lists.allOffices && <Filter label={t('jstock.office')} value={f.location_id} onChange={set('location_id')} options={lists.offices.map((o) => [String(o.id), o.code])} />}
      <Select value={f.status} onValueChange={(v) => v && set('status')(v)}>
        <SelectTrigger className="w-full sm:w-44" aria-label={t('jstock.status')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STATUSES.map((s) => (
            <SelectItem key={s} value={s}>
              {t(`jstock.statuses.${s}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FilterBar>
  );
}

function Pager({ page, total, onPage }) {
  const { t } = useTranslation();
  if (total <= PAGE) return null;
  return (
    <div className="flex items-center justify-between text-sm text-muted-foreground">
      <span>{t('stock.showing', { from: (page - 1) * PAGE + 1, to: Math.min(page * PAGE, total), total })}</span>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page === 1} onClick={() => onPage(page - 1)}>
          {t('stock.prev')}
        </Button>
        <Button variant="outline" size="sm" disabled={page * PAGE >= total} onClick={() => onPage(page + 1)}>
          {t('stock.next')}
        </Button>
      </div>
    </div>
  );
}

/** Current rate sheets of the offices on screen (prices are in each office's currency). */
function useRates(rows) {
  const ids = [...new Set(rows.map((r) => r.location.id))];
  const qs = useQueries({ queries: ids.map((id) => ({ queryKey: ['jewellery', 'rates', 'current', id], queryFn: async () => (await api(`/jewellery/rates/current?location_id=${id}`)).data })) });
  return new Map(ids.map((id, i) => [id, qs[i].data]));
}


function Tagged({ lists, purities }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [f, setF] = useState(START);
  const [page, setPage] = useState(1);
  const [view, setView] = useState(() => localStorage.getItem('mod-jstock-view') ?? 'grid');
  const q = useQuery({ queryKey: ['jstock', 'tagged', f, page], queryFn: () => api(listUrl('tagged', f, page, PAGE)), placeholderData: (p) => p });
  const rows = q.data?.data ?? [];
  const rates = useRates(rows);
  const cat = (r) => lists.categories.find((c) => c.id === r.jewellery_category.id);
  const price = (r) => todaysPrice(r, rates.get(r.location.id), cat(r));
  const set = (k) => (v) => (setF((o) => ({ ...o, [k]: v })), setPage(1));
  const pick = (v) => (setView(v), localStorage.setItem('mod-jstock-view', v));
  const open = (r) => navigate(`/jewellery/stock/${r.id}`);
  const priceText = (r) => {
    const p = price(r);
    return p ? money(p.amount, p.currency) : '—';
  };
  const columns = [
    { key: 'photo', label: '', phone: false, className: 'w-14', render: (r) => <div className="size-10 overflow-hidden rounded-md"><Photo id={r.photo_id} alt={r.tag_no} /></div> },
    { key: 'tag', title: true, label: t('jstock.tag'), render: (r) => <span className="font-medium">{r.tag_no}</span> },
    { key: 'cat', label: t('jstock.category'), render: (r) => `${r.jewellery_category.name} · ${r.purity_name}` },
    { key: 'design', label: t('jstock.design'), tablet: false, wide: false, render: (r) => r.design_no ?? '—' },
    { key: 'office', label: t('jstock.office'), render: (r) => r.location.code },
    { key: 'net', label: t('jstock.net'), className: 'text-right tabular-nums', render: (r) => grams(r.net_weight_g) },
    { key: 'cost', label: t('jstock.cost'), tablet: false, wide: false, className: 'text-right tabular-nums', render: (r) => (r.cost_amount != null ? money(r.cost_amount, r.cost_currency_code) : '—') },
    { key: 'price', label: t('jstock.price'), className: 'text-right tabular-nums', render: priceText },
    { key: 'status', label: t('jstock.status'), render: (r) => <JStockStatus status={r.status} /> },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Filters f={f} set={set} lists={lists} tracking="tagged" purities={purities} />
        <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={!rows.length} title={t('jstock.printShownHint')} onClick={() => navigate(tagsUrl(rows.map((r) => r.id)))}>
          <Printer /> {t('jstock.printTags')}
        </Button>
        <div className="inline-flex rounded-lg border p-0.5" role="group" aria-label={t('jstock.view')}>
          {[
            ['grid', LayoutGrid, t('jstock.grid')],
            ['table', Rows3, t('jstock.table')],
          ].map(([v, Icon, label]) => (
            <Button key={v} size="sm" variant={view === v ? 'secondary' : 'ghost'} aria-pressed={view === v} onClick={() => pick(v)}>
              <Icon /> {label}
            </Button>
          ))}
        </div>
        </div>
      </div>
      {view === 'table' ? (
        <Table columns={columns} rows={rows} loading={q.isPending} empty={t('jstock.emptyTagged')} rowLabel={(r) => r.tag_no} onRowClick={open} />
      ) : q.isPending ? null : rows.length === 0 ? (
        <p className="rounded-lg border bg-card px-5 py-6 text-sm text-muted-foreground">{t('jstock.emptyTagged')}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {rows.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => open(r)} className="w-full overflow-hidden rounded-lg border bg-card text-left shadow-sm transition hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                <div className="aspect-[6/5]">
                  <Photo id={r.photo_id} alt={r.tag_no} />
                </div>
                <div className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold">{r.tag_no}</span>
                    <JStockStatus status={r.status} />
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {r.jewellery_category.name} · {r.purity_name}
                  </p>
                  <div className="flex items-end justify-between border-t pt-3 text-sm">
                    <div>
                      <p className="text-xs text-muted-foreground">{t('jstock.net')}</p>
                      <p className="font-medium tabular-nums">{grams(r.net_weight_g)} g</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-muted-foreground">{t('jstock.price')}</p>
                      <p className="font-semibold tabular-nums">{priceText(r)}</p>
                    </div>
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Pager page={page} total={q.data?.total ?? 0} onPage={setPage} />
    </div>
  );
}

function ByWeight({ lists, purities }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [f, setF] = useState(START);
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['jstock', 'weight', f, page], queryFn: () => api(listUrl('weight', f, page, PAGE)), placeholderData: (p) => p });
  const rows = q.data?.data ?? [];
  const tot = weightTotals(rows);
  const set = (k) => (v) => (setF((o) => ({ ...o, [k]: v })), setPage(1));
  const costs = Object.entries(tot.cost).map(([c, v]) => money(v, c)).join(' · ') || '—';
  const columns = [
    { key: 'office', label: t('jstock.office'), render: (r) => r.location.code },
    { key: 'cat', title: true, label: t('jstock.category'), render: (r) => <span className="font-medium">{r.jewellery_category.name}</span> },
    { key: 'metal', label: t('jstock.metal'), render: (r) => t(`jstock.metals.${r.metal}`) },
    { key: 'karat', label: t('jstock.karat'), render: (r) => r.purity_name },
    { key: 'qty', label: t('jstock.quantity'), className: 'text-right tabular-nums', render: (r) => r.quantity ?? 0 },
    { key: 'gross', label: t('jstock.gross'), tablet: false, wide: false, className: 'text-right tabular-nums', render: (r) => grams(r.gross_weight_g) },
    { key: 'net', label: t('jstock.net'), className: 'text-right tabular-nums', render: (r) => grams(r.net_weight_g) },
    { key: 'reserved', label: t('jstock.reserved'), tablet: false, wide: false, className: 'text-right tabular-nums', render: (r) => grams(r.reserved_weight_g ?? 0) },
    { key: 'avg', label: t('jstock.avgCost'), className: 'text-right tabular-nums', render: (r) => (avgCost(r) == null ? '—' : `${money(avgCost(r), r.cost_currency_code)}/g`) },
    { key: 'status', label: t('jstock.status'), phone: false, render: (r) => <JStockStatus status={r.status} /> },
  ];
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          [t('jstock.totalGross'), `${grams(tot.gross)} g`, t('jstock.lots', { count: rows.length })],
          [t('jstock.totalNet'), `${grams(tot.net)} g`, t('jstock.pieces', { count: tot.quantity })],
          [t('jstock.totalReserved'), `${grams(tot.reserved)} g`, t('jstock.reservedHint')],
          [t('jstock.totalCost'), costs, t('jstock.costHint')],
        ].map(([label, value, sub]) => (
          <section key={label} className="space-y-1 rounded-lg border bg-card p-4 shadow-sm" aria-label={label}>
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className="text-xl font-semibold tabular-nums">{value}</p>
            <p className="text-xs text-muted-foreground">{sub}</p>
          </section>
        ))}
      </div>
      <Filters f={f} set={set} lists={lists} tracking="weight" purities={purities} />
      <Table columns={columns} rows={rows} loading={q.isPending} empty={t('jstock.emptyWeight')} rowLabel={(r) => `${r.location.code} ${r.jewellery_category.name} ${r.purity_name}`} onRowClick={(r) => navigate(`/jewellery/stock/${r.id}`)} />
      <Pager page={page} total={q.data?.total ?? 0} onPage={setPage} />
    </div>
  );
}

export default function JewelleryStock() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const manage = can(user, 'jewellery', 'jewellery.stock.manage');
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'weight' ? 'weight' : 'tagged';
  const lists = useLists();
  const rates = useQuery({ queryKey: ['jewellery', 'rates', 'current', 'base'], queryFn: async () => (await api('/jewellery/rates/current')).data });
  const purities = [...new Set((rates.data?.data ?? []).map((r) => r.purity_name))];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('jstock.title')}
        subtitle={t('jstock.subtitle')}
        action={
          manage && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => setAdding(true)}>
                <Plus /> {t('jstock.addOne')}
              </Button>
              <Button onClick={() => navigate('/jewellery/stock/new')}>
                <SquareStack /> {t('jstock.addPieces')}
              </Button>
            </div>
          )
        }
      />
      {adding && <AddOneDialog onClose={() => setAdding(false)} />}
      <Tabs value={tab} onValueChange={(v) => setParams(v === 'tagged' ? {} : { tab: v })}>
        <TabsList>
          <TabsTrigger value="tagged">{t('jstock.tagged')}</TabsTrigger>
          <TabsTrigger value="weight">{t('jstock.byWeight')}</TabsTrigger>
        </TabsList>
        <TabsContent value="tagged" className="pt-4">
          <Tagged lists={lists} purities={purities} />
        </TabsContent>
        <TabsContent value="weight" className="pt-4">
          <ByWeight lists={lists} purities={purities} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
