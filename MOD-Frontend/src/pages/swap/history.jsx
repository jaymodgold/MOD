import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/lib/api';
import { money } from '@/lib/format';
import { ChargeRows } from './waiting';

// History tab (Stitch "Swap history"): every charge, newest first, by party, metal, status and
// period, with the period's total per currency.

const ALL = 'all';
const PAGE = 100;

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

export default function History() {
  const { t } = useTranslation();
  const [f, setF] = useState({ party_id: ALL, metal: ALL, status: ALL, from: '', to: '' });
  const [page, setPage] = useState(1);
  const parties = useQuery({ queryKey: ['parties', 'pick'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data });
  const q = useQuery({
    queryKey: ['swap', 'charges', 'history', f, page],
    queryFn: async () => {
      const p = new URLSearchParams({ page: String(page), page_size: String(PAGE) });
      for (const [k, v] of Object.entries(f)) if (v && v !== ALL) p.set(k, v);
      return api(`/bullion/swap/charges?${p}`);
    },
    placeholderData: (prev) => prev,
  });
  const set = (k) => (v) => (setF({ ...f, [k]: v?.target ? v.target.value : v }), setPage(1));
  const rows = q.data?.data ?? [];
  const pages = Math.max(1, Math.ceil((q.data?.total ?? 0) / PAGE));
  const totals = Object.entries(rows.filter((c) => c.status === 'approved').reduce((a, c) => ({ ...a, [c.currency_code]: (a[c.currency_code] ?? 0) + Number(c.amount) }), {}));
  return (
    <div className="space-y-4">
      <div className="flex flex-col flex-wrap gap-3 sm:flex-row sm:items-end">
        <Filter label={t('invoices.party')} value={f.party_id} onChange={set('party_id')} options={(parties.data ?? []).map((p) => [String(p.id), p.name])} />
        <Filter label={t('reception.metal')} value={f.metal} onChange={set('metal')} options={['gold', 'silver'].map((m) => [m, t(`metal.${m}`)])} />
        <Filter label={t('setup.status')} value={f.status} onChange={set('status')} options={['pending', 'approved', 'rejected', 'cancelled'].map((s) => [s, t(`swap.status.${s}`)])} />
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('swap.from')}</span>
          <Input type="date" value={f.from} onChange={set('from')} aria-label={t('swap.from')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('swap.to')}</span>
          <Input type="date" value={f.to} onChange={set('to')} aria-label={t('swap.to')} />
        </label>
      </div>
      {totals.length > 0 && (
        <p className="text-sm">
          {t('swap.approvedTotal')}: <span className="font-semibold tabular-nums">{totals.map(([c, v]) => money(v, c)).join(' · ')}</span>
          {pages > 1 && <span className="text-muted-foreground"> ({t('swap.thisPage')})</span>}
        </p>
      )}
      <div className="overflow-x-auto rounded-lg border bg-card shadow-sm">
        {rows.length ? <ChargeRows rows={rows} showStatus /> : <p className="px-3 py-8 text-center text-muted-foreground">{q.isPending ? '…' : t('swap.noCharges')}</p>}
      </div>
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
