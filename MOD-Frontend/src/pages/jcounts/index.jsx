import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { count as fmtCount, longDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Field, FormScreen, PageHeader, FilterBar, SearchBox, Table } from '../setup/common';
import { CountStatus } from './parts';
import { ALL, STATUSES, listUrl, signedGrams } from './rules';

// Jewellery stock counts (Stitch "MOD Gold — Stock counts"): list with office, counter, date,
// expected / counted pieces, missing, weight difference and status; "New count" opens a count for
// an office and (optionally) some categories, then its page.

const PAGE = 50;

function NewCountDialog({ onClose }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const allOffices = user?.access?.jewellery?.scope?.type === 'all';
  const [office, setOffice] = useState('');
  const [cats, setCats] = useState(() => new Set());
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState();
  const categories = useQuery({ queryKey: ['jewellery', 'categories', 'all'], queryFn: async () => (await api('/jewellery/categories?page_size=200')).data });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  const open = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api('/jewellery/stock-counts', { method: 'POST', body }),
    onSuccess: (res) => {
      toast.success(t('jcount.opened', { no: res.data.count_no }));
      navigate(`/jewellery/stock-counts/${res.data.id}`);
    },
    onError: (e) => toast.error(e.message),
  });
  const toggle = (id) => setCats((s) => (s.has(id) ? (s.delete(id), new Set(s)) : new Set(s.add(id))));
  const submit = (e) => {
    e.preventDefault();
    if (allOffices && !office) return setError(t('jstock.err.required'));
    setError();
    open.mutate({ ...(allOffices && { location_id: Number(office) }), ...(cats.size && { category_ids: [...cats] }), ...(remarks.trim() && { remarks: remarks.trim() }) });
  };
  return (
    <FormScreen open title={t('jcount.new')} description={t('jcount.newDesc')} onClose={onClose} onSubmit={submit} saving={open.isPending} saveLabel={t('jcount.start')}>
      {allOffices && (
        <Field id="nc_office" label={t('jstock.office')} error={error}>
          <Select value={office} onValueChange={setOffice}>
            <SelectTrigger id="nc_office" className="w-full" aria-label={t('jstock.office')}>
              <SelectValue placeholder={t('jstock.chooseOffice')} />
            </SelectTrigger>
            <SelectContent>
              {(offices.data ?? []).map((o) => (
                <SelectItem key={o.id} value={String(o.id)}>{`${o.code} · ${o.name}`}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('jcount.categories')}</legend>
        <p className="text-xs text-muted-foreground">{t('jcount.categoriesHint')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {(categories.data ?? [])
            .filter((c) => c.is_active)
            .map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm">
                <Checkbox checked={cats.has(c.id)} onCheckedChange={() => toggle(c.id)} aria-label={c.name} />
                {c.name} <span className="text-muted-foreground">· {t(`jstock.tracking.${c.tracking_type}`)}</span>
              </label>
            ))}
        </div>
      </fieldset>
      <Field id="nc_remarks" label={t('jcount.remarks')}>
        <Textarea id="nc_remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
    </FormScreen>
  );
}

export default function StockCounts() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const allOffices = user?.access?.jewellery?.scope?.type === 'all';
  const manage = can(user, 'jewellery', 'jewellery.stock.manage');
  const [f, setF] = useState({ search: '', status: ALL, location_id: ALL });
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ['jcounts', 'list', f, page], queryFn: () => api(listUrl(f, page, PAGE)), placeholderData: (p) => p });
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data, enabled: allOffices });
  const set = (k) => (v) => (setF((o) => ({ ...o, [k]: v })), setPage(1));
  const total = q.data?.total ?? 0;
  const columns = [
    { key: 'no', title: true, label: t('jcount.number'), render: (c) => <span className="font-medium">{c.count_no}</span> },
    { key: 'office', label: t('jstock.office'), render: (c) => c.location.code },
    { key: 'by', label: t('jcount.countedBy'), tablet: false, wide: false, render: (c) => c.counted_by_user?.name ?? '—' },
    { key: 'date', label: t('jcount.date'), render: (c) => longDate(c.counted_at ?? c.created_at) },
    { key: 'expected', label: t('jcount.expected'), className: 'text-right tabular-nums', render: (c) => fmtCount(c.totals.expected_pieces) },
    { key: 'counted', label: t('jcount.counted'), className: 'text-right tabular-nums', render: (c) => fmtCount(c.totals.counted_pieces) },
    { key: 'missing', label: t('jcount.missing'), className: 'text-right tabular-nums', render: (c) => <span className={cn(c.totals.missing > 0 && 'text-destructive')}>{c.totals.missing}</span> },
    { key: 'diff', label: t('jcount.weightDiff'), className: 'text-right tabular-nums', render: (c) => <span className={cn(Number(c.totals.weight_difference_g) < 0 && 'text-destructive')}>{signedGrams(c.totals.weight_difference_g)}</span> },
    { key: 'status', label: t('jstock.status'), render: (c) => <CountStatus status={c.status} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={t('jcount.title')}
        subtitle={t('jcount.subtitle')}
        action={
          manage && (
            <Button onClick={() => setAdding(true)}>
              <Plus /> {t('jcount.new')}
            </Button>
          )
        }
      />
      <FilterBar>
        <SearchBox className="min-w-[220px] flex-1 sm:max-w-none" value={f.search} onChange={set('search')} placeholder={t('jcount.search')} />
        {allOffices && (
          <Select value={f.location_id} onValueChange={(v) => v && set('location_id')(v)}>
            <SelectTrigger className="w-full sm:w-44" aria-label={t('jstock.office')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>{t('jcount.allOffices')}</SelectItem>
              {(offices.data ?? []).map((o) => (
                <SelectItem key={o.id} value={String(o.id)}>
                  {o.code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Select value={f.status} onValueChange={(v) => v && set('status')(v)}>
          <SelectTrigger className="w-full sm:w-44" aria-label={t('jstock.status')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('jcount.allStatuses')}</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(`jcount.statuses.${s}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterBar>
      <Table columns={columns} rows={q.data?.data ?? []} loading={q.isPending} empty={t('jcount.empty')} rowLabel={(c) => c.count_no} onRowClick={(c) => navigate(`/jewellery/stock-counts/${c.id}`)} />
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
      {adding && <NewCountDialog onClose={() => setAdding(false)} />}
    </div>
  );
}
