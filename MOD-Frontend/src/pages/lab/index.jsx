import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FlaskConical, Layers } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, relativeDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useDesktop } from '@/lib/use-media';
import { PageHeader, FilterBar, SearchBox, Table } from '../setup/common';
import { Segmented } from '../rates/chart';
import { StatusBadge } from '../reception/parts';
import { ResultForm } from './result';
import { NewLotDialog } from './new-lot';
import { Lots } from './lots';
import { PurityReports } from '../purity/list';

// Laboratory from the Stitch design ("MOD Gold — Lab work queue"): the queue of pieces waiting
// or at the lab (oldest first) beside the result form on desktop; on tablet and phone the
// result opens in place of the queue with a back link. Ticked waiting bars make a lab lot (B2.5);
// a Lots tab lists lots and a Reports tab lists saved reports.

const ALL = 'all';
const PAGE = 50;

function QueueItem({ p, active, onSelect, check }) {
  const { t } = useTranslation();
  const w = p.office_gross_weight_g ?? p.declared_gross_weight_g;
  return (
    <li className={cn('flex items-start rounded-lg border bg-card transition-colors', active ? 'border-primary bg-muted' : 'hover:bg-muted')}>
      {check && (
        <div className="py-4 pl-3">
          <Checkbox aria-label={t('lots.selectBar', { no: p.reception.reception_no, n: p.line_no })} disabled={!check.can} checked={check.on} onCheckedChange={check.toggle} />
        </div>
      )}
      <button type="button" onClick={() => onSelect(p.id)} aria-label={`${p.reception.reception_no} ${t('lab.pieceN', { n: p.line_no })}`} aria-current={active ? 'true' : undefined} className="min-w-0 flex-1 space-y-1 rounded-lg p-3.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{t('lab.pieceN', { n: p.line_no })}</span>
          <span className="text-sm tabular-nums">{w != null && `${grams(w)} g`}</span>
        </div>
        {p.lot && (
          <Badge variant="secondary" className="gap-1">
            <Layers className="size-3" /> {p.lot.lot_no} · {p.lot.lab.name}
          </Badge>
        )}
        <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {t(`reception.itemType.${p.item_type}`)}
            {p.declared_karat != null && ` · ${Number(p.declared_karat)} K`}
          </span>
          {p.status !== 'received' && <StatusBadge status={p.status} />}
        </p>
      </button>
    </li>
  );
}

function Queue({ canEdit }) {
  const { t } = useTranslation();
  const desktop = useDesktop();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState(ALL);
  const [picked, setPicked] = useState([]);
  const [lotOpen, setLotOpen] = useState(false);
  const q = useQuery({
    queryKey: ['lab', 'queue', status],
    queryFn: async () => (await api(`/bullion/lab/queue?page_size=200${status === ALL ? '' : `&status=${status}`}`)).data,
  });
  const rows = q.data ?? [];
  const selectedId = Number(params.get('piece')) || null;
  const select = (id) => setParams(id ? { tab: 'queue', piece: String(id) } : { tab: 'queue' }, { replace: !id });
  const selected = rows.find((p) => p.id === selectedId) ?? (desktop ? rows[0] : null);
  // Bars for a new lot: waiting, in no lot, and of the same office and metal as the first ticked.
  const pickedRows = rows.filter((p) => picked.includes(p.id));
  const first = pickedRows[0];
  const canPick = (p) => p.status === 'received' && !p.lot && (!first || (p.reception.metal === first.reception.metal && p.reception.location.id === first.reception.location.id));
  // The queue by reception: oldest reception first, its bars under it.
  const groups = [];
  for (const p of rows) {
    let g = groups.find((x) => x.reception.id === p.reception.id);
    if (!g) groups.push((g = { reception: p.reception, bars: [] }));
    g.bars.push(p);
  }
  const tickAll = (g, on) => {
    const ids = g.bars.filter(canPick).map((p) => p.id);
    setPicked(on ? [...new Set([...picked, ...ids])] : picked.filter((x) => !ids.includes(x)));
  };
  const check = (p) =>
    canEdit && { can: canPick(p) || picked.includes(p.id), on: picked.includes(p.id), toggle: (on) => setPicked(on ? [...picked, p.id] : picked.filter((x) => x !== p.id)) };
  const onSaved = () => {
    // The tested piece leaves the queue: go on with the next one (desktop) or back to the list.
    const next = rows.find((p) => p.id !== selected?.id);
    select(desktop && next ? next.id : null);
  };

  const list = (
    <div className="space-y-3">
      <Segmented
        label={t('setup.status')}
        value={status}
        onChange={setStatus}
        options={[ALL, 'received', 'in_lab'].map((v) => ({ value: v, label: v === ALL ? t('lab.all') : t(`lab.queueStatus.${v}`) }))}
      />
      {canEdit && (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">{picked.length ? t('lots.picked', { count: picked.length }) : t('lots.tickHint')}</p>
          <Button size="sm" disabled={!picked.length} onClick={() => setLotOpen(true)}>
            <Layers /> {t('lots.new')}
          </Button>
        </div>
      )}
      {q.isPending ? (
        <Skeleton className="h-40" />
      ) : rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
          <FlaskConical className="size-6" />
          {t('lab.emptyQueue')}
        </div>
      ) : (
        <div className="space-y-4">
          {groups.map((g) => {
            const pickable = g.bars.filter(canPick);
            const allOn = pickable.length > 0 && pickable.every((p) => picked.includes(p.id));
            return (
              <section key={g.reception.id} className="space-y-2">
                <div className="flex items-center gap-2 px-1">
                  {canEdit && <Checkbox aria-label={t('lots.selectAll', { no: g.reception.reception_no })} disabled={!pickable.length && !allOn} checked={allOn} onCheckedChange={(on) => tickAll(g, on)} />}
                  <div className="min-w-0 flex-1">
                    <Link to={`/bullion/reception/${g.reception.id}`} className="font-semibold hover:underline">
                      {g.reception.reception_no}
                    </Link>
                    <p className="truncate text-xs text-muted-foreground">
                      <span>{g.reception.party.name}</span> · {relativeDateTime(g.reception.received_at)} · {t('lots.barsCount', { count: g.bars.length })}
                    </p>
                  </div>
                </div>
                <ul className="space-y-2">
                  {g.bars.map((p) => (
                    <QueueItem key={p.id} p={p} active={selected?.id === p.id} onSelect={select} check={check(p)} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );

  const dialog = (
    <NewLotDialog
      open={lotOpen}
      onClose={() => (setLotOpen(false), setPicked([]))}
      pieces={picked}
      metal={first?.reception.metal}
      locationId={first?.reception.location.id}
    />
  );
  if (!desktop) {
    return (
      <>
        {selected ? <ResultForm key={selected.id} piece={selected} onBack={() => select(null)} onSaved={onSaved} canEdit={canEdit} /> : list}
        {dialog}
      </>
    );
  }
  return (
    <div className="grid grid-cols-[22rem_1fr] items-start gap-6">
      {dialog}
      <div className="sticky top-4 max-h-[calc(100svh-8rem)] overflow-y-auto">{list}</div>
      <div>
        {selected ? <ResultForm key={selected.id} piece={selected} onSaved={onSaved} canEdit={canEdit} /> : <p className="py-16 text-center text-muted-foreground">{t('lab.pick')}</p>}
      </div>
    </div>
  );
}

/** The page's reports grouped by lot, in the order they first appear; reports without a lot come last. */
function groupByLot(rows) {
  const groups = [];
  for (const r of rows) {
    const key = r.lot ? `l${r.lot.id}` : 'none';
    let g = groups.find((x) => x.key === key);
    if (!g) groups.push((g = { key, lot: r.lot, lab: r.lab, rows: [] }));
    g.rows.push(r);
  }
  return groups.sort((a, b) => (a.lot ? 0 : 1) - (b.lot ? 0 : 1));
}

function Reports() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [method, setMethod] = useState(ALL);
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['lab', 'reports', { search, method, page }],
    queryFn: async ({ signal }) => {
      const p = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
      if (search) p.set('search', search);
      if (method !== ALL) p.set('test_method', method);
      return api(`/bullion/lab/reports?${p}`, { signal });
    },
    placeholderData: (prev) => prev,
  });
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const columns = [
    { key: 'no', label: t('lab.reportNo'), title: true, render: (r) => <span className="font-medium">{r.report_no}</span> },
    { key: 'date', label: t('lab.testedAt'), render: (r) => relativeDateTime(r.tested_at) },
    { key: 'piece', label: t('lab.piece'), render: (r) => (r.reception ? `${r.reception.reception_no} · ${t('lab.pieceN', { n: r.piece.line_no })}` : r.stock?.stock_code) },
    { key: 'party', label: t('reception.supplier'), tablet: false, render: (r) => r.reception?.party.name ?? '—' },
    { key: 'method', label: t('reception.testMethod'), render: (r) => t(`reception.method.${r.test_method}`) },
    { key: 'purity', label: t('lab.purityPct'), className: 'text-right', render: (r) => <span className="tabular-nums">{r.purity_pct == null ? '—' : Number(r.purity_pct).toFixed(2)}</span> },
    { key: 'fine', label: t('lab.fineG'), className: 'text-right', render: (r) => <span className="tabular-nums">{r.fine_weight_g == null ? '—' : grams(r.fine_weight_g)}</span> },
    { key: 'by', label: t('lab.testedBy'), tablet: false, phone: false, render: (r) => (r.tested_by ? `${r.tested_by.first_name} ${r.tested_by.last_name}` : '—') },
  ];
  const filter = (set) => (v) => (set(v), setPage(1));
  return (
    <div className="space-y-4">
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={search} onChange={filter(setSearch)} placeholder={t('lab.search')} />
        <Select value={method} onValueChange={filter(setMethod)}>
          <SelectTrigger className="w-full sm:w-48" aria-label={t('reception.testMethod')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[ALL, 'fire_assay', 'xrf', 'density'].map((v) => (
              <SelectItem key={v} value={v}>
                {v === ALL ? t('lab.allMethods') : t(`reception.method.${v}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterBar>
      {q.isPending && <Table columns={columns} rows={[]} loading />}
      {!q.isPending && !(q.data?.data ?? []).length && <Table columns={columns} rows={[]} empty={t('lab.noReports')} />}
      {groupByLot(q.data?.data ?? []).map((g) => (
        <div key={g.key} className="overflow-hidden rounded-lg border bg-card shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/50 px-4 py-2.5 text-sm">
            {g.lot ? (
              <Link className="font-medium hover:underline" to={`/bullion/lab/lots/${g.lot.id}`}>
                {g.lot.lot_no}
              </Link>
            ) : (
              <span className="font-medium">{t('lab.noLot')}</span>
            )}
            <span className="text-xs text-muted-foreground">
              {g.lot ? `${t(`lots.types.${g.lot.lot_type}`)} · ${g.lab?.name ?? ''} · ` : ''}
              {t('lab.reportsCount', { count: g.rows.length })}
            </span>
          </div>
          <Table columns={columns} rows={g.rows} onRowClick={(r) => navigate(`/bullion/lab/reports/${r.id}`)} rowLabel={(r) => r.report_no} />
        </div>
      ))}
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

export default function Lab() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  // Lots open first; a link with a piece (the queue's own) still opens the queue.
  const tab = ['queue', 'reports', 'lots', 'purity'].includes(params.get('tab')) ? params.get('tab') : params.get('piece') ? 'queue' : 'lots';
  const count = useQuery({ queryKey: ['lab', 'queue', ALL], queryFn: async () => (await api('/bullion/lab/queue?page_size=200')).data });
  return (
    <div className="space-y-6">
      <PageHeader title={t('lab.title')} />
      <Tabs value={tab} onValueChange={(v) => setParams({ tab: v })}>
        <TabsList>
          <TabsTrigger value="lots">{t('lots.title')}</TabsTrigger>
          <TabsTrigger value="queue">{t('lab.queue', { count: count.data?.length ?? 0 })}</TabsTrigger>
          <TabsTrigger value="reports">{t('lab.reports')}</TabsTrigger>
          <TabsTrigger value="purity">{t('purity.title')}</TabsTrigger>
        </TabsList>
        <TabsContent value="queue" className="pt-4">
          <Queue canEdit={can(user, 'bullion', 'bullion.reception.manage')} />
        </TabsContent>
        <TabsContent value="lots" className="pt-4">
          <Lots canEdit={can(user, 'bullion', 'bullion.reception.manage')} />
        </TabsContent>
        <TabsContent value="reports" className="pt-4">
          <Reports />
        </TabsContent>
        <TabsContent value="purity" className="pt-4">
          <PurityReports />
        </TabsContent>
      </Tabs>
    </div>
  );
}
