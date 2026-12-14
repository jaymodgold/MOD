import { useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { usePhone } from '@/lib/use-media';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useOffice } from '@/layout/use-office';
import { shortDateTime } from '@/lib/format';
import { ActionBadge, ReasonDialog, StatusBadge } from './parts';
import { amountText, personName, typeLabel } from './labels';
import { ApprovalDetails } from './details';
import { useApprovalActions, useApprovalList } from './use-approvals';

// Approvals from the Stitch designs ("MOD Gold — Approvals", "Approval details + reject",
// "Approvals history"), plus a "My requests" tab.

const ALL = 'all';
const STATUSES = { history: ['approved', 'returned', 'rejected', 'cancelled'], mine: ['pending', 'returned', 'approved', 'rejected', 'cancelled'] };

function FilterSelect({ label, value, onChange, options }) {
  const { t } = useTranslation();
  return (
    <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? '' : v)}>
      <SelectTrigger className="w-full sm:w-52" aria-label={label}>
        <span className="text-muted-foreground">{label}:</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{t('approvals.filters.all')}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={String(o.value)}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export default function Approvals() {
  const { t } = useTranslation();
  const { module } = useParams();
  const { officeId } = useOffice();
  const [params, setParams] = useSearchParams();
  const tab = ['waiting', 'history', 'mine'].includes(params.get('tab')) ? params.get('tab') : 'waiting';
  const openId = Number(params.get('id')) || null;
  const [f, setF] = useState({ table_name: '', location_id: '', requested_by: '', status: '', from: '', to: '' });
  const [selected, setSelected] = useState(new Set());
  const [asking, setAsking] = useState(null); // { id, decision }

  const filters = useMemo(
    () => ({
      in_module: module,
      table_name: f.table_name,
      location_id: officeId ? String(officeId) : f.location_id,
      requested_by: tab === 'mine' ? '' : f.requested_by,
      status: tab === 'waiting' ? '' : f.status,
      from: tab === 'history' ? f.from : '',
      to: tab === 'history' && f.to ? `${f.to}T23:59:59` : '',
    }),
    [module, f, officeId, tab],
  );
  const list = useApprovalList(tab, filters);
  const waiting = useApprovalList('waiting', { in_module: module });
  const { decide, bulk, cancel } = useApprovalActions();
  const busy = decide.isPending || bulk.isPending || cancel.isPending;

  const setParam = (k, v) => {
    const next = new URLSearchParams(params);
    if (v == null) next.delete(k);
    else next.set(k, v);
    setParams(next, { replace: k === 'tab' });
  };
  const switchTab = (v) => {
    setSelected(new Set());
    setF((x) => ({ ...x, status: '' }));
    setParam('tab', v === 'waiting' ? null : v);
  };
  const rows = list.data?.data ?? [];
  const choices = list.data?.filters ?? { types: [], offices: [], requesters: [] };
  const allChecked = tab === 'waiting' && rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggle = (id) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const approve = (id) => decide.mutate({ id, decision: 'approve' }, { onSuccess: () => setParam('id', null) });
  const confirmReason = (note) =>
    decide.mutate({ ...asking, note }, { onSuccess: () => (setAsking(null), setParam('id', null)) });

  const phone = usePhone();
  const actionsFor = (r) =>
    tab === 'waiting' ? (
          <>
            <Button size="sm" disabled={busy} onClick={() => approve(r.id)}>
              {t('approvals.buttons.approve')}
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking({ id: r.id, decision: 'return' })}>
              {t('approvals.buttons.return')}
            </Button>
            <Button size="sm" variant="outline" className="text-destructive" disabled={busy} onClick={() => setAsking({ id: r.id, decision: 'reject' })}>
              {t('approvals.buttons.reject')}
            </Button>
          </>
        ) : tab === 'mine' && ['pending', 'returned'].includes(r.status) ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => cancel.mutate(r.id)}>
            {t('approvals.buttons.cancelRequest')}
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setParam('id', String(r.id))}>
            {t('dashboard.open')}
          </Button>
        );
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('nav.approvals')}</h1>

      <Tabs value={tab} onValueChange={switchTab}>
        <TabsList variant="line">
          <TabsTrigger value="waiting">
            {t('approvals.tabs.waiting')}
            {waiting.data ? ` (${waiting.data.total})` : ''}
          </TabsTrigger>
          <TabsTrigger value="history">{t('approvals.tabs.history')}</TabsTrigger>
          <TabsTrigger value="mine">{t('approvals.tabs.mine')}</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <FilterSelect
          label={t('approvals.filters.type')}
          value={f.table_name}
          onChange={(v) => setF((x) => ({ ...x, table_name: v }))}
          options={choices.types.map((v) => ({ value: v, label: typeLabel(t, v) }))}
        />
        {!officeId && (
          <FilterSelect
            label={t('approvals.filters.office')}
            value={f.location_id}
            onChange={(v) => setF((x) => ({ ...x, location_id: v }))}
            options={choices.offices.map((o) => ({ value: o.id, label: o.name }))}
          />
        )}
        {tab !== 'mine' && (
          <FilterSelect
            label={t('approvals.filters.requestedBy')}
            value={f.requested_by}
            onChange={(v) => setF((x) => ({ ...x, requested_by: v }))}
            options={choices.requesters.map((u) => ({ value: u.id, label: personName(u) }))}
          />
        )}
        {tab !== 'waiting' && (
          <FilterSelect
            label={t('approvals.filters.status')}
            value={f.status}
            onChange={(v) => setF((x) => ({ ...x, status: v }))}
            options={STATUSES[tab].map((s) => ({ value: s, label: t(`approvals.statuses.${s}`) }))}
          />
        )}
        {tab === 'history' && (
          <div className="flex items-center gap-2">
            <Input type="date" aria-label={t('approvals.filters.from')} className="w-40" value={f.from} onChange={(e) => setF((x) => ({ ...x, from: e.target.value }))} />
            <span className="text-muted-foreground">–</span>
            <Input type="date" aria-label={t('approvals.filters.to')} className="w-40" value={f.to} onChange={(e) => setF((x) => ({ ...x, to: e.target.value }))} />
          </div>
        )}
      </div>

      {tab === 'waiting' && selected.size > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-xl border bg-card px-5 py-3 shadow-xs">
          <span className="font-medium">{t('approvals.selected', { count: selected.size })}</span>
          <Button disabled={busy} onClick={() => bulk.mutate([...selected], { onSuccess: () => setSelected(new Set()) })}>
            <Check /> {t('approvals.buttons.approveSelected')}
          </Button>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
        {list.isPending ? (
          <div className="space-y-2 p-4">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-muted-foreground">{t(`approvals.empty.${tab}`)}</p>
        ) : (
          phone ? (
            <ul className="divide-y">
              {rows.map((r) => (
                <li key={r.id} className="space-y-3 p-4">
                  <div className="flex items-start gap-3">
                    {tab === 'waiting' && (
                      <Checkbox className="mt-1" aria-label={t('approvals.select', { id: r.id })} checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} />
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <button type="button" className="text-left font-medium underline-offset-4 hover:underline" onClick={() => setParam('id', String(r.id))}>
                          {typeLabel(t, r.table_name)} · {r.subject?.number ?? '—'}
                        </button>
                        {tab === 'waiting' ? <ActionBadge action={r.action} /> : <StatusBadge status={r.status} />}
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {r.location?.name ?? '—'}
                        {tab !== 'mine' && ` · ${t('approvals.req')}: ${personName(r.requested_by)}`}
                      </p>
                      <p className="font-semibold tabular-nums">{amountText(r.subject)}</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 [&>button]:flex-1">{actionsFor(r)}</div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-muted-foreground">
                  <tr>
                    {tab === 'waiting' && (
                      <th className="w-10 px-4 py-3">
                        <Checkbox
                          aria-label={t('approvals.selectAll')}
                          checked={allChecked}
                          onCheckedChange={(c) => setSelected(c ? new Set(rows.map((r) => r.id)) : new Set())}
                        />
                      </th>
                    )}
                    <th className="px-4 py-3 font-medium">{t('approvals.columns.type')}</th>
                    <th className="px-4 py-3 font-medium">{t('approvals.columns.number')}</th>
                    <th className="px-4 py-3 font-medium">{t('approvals.columns.action')}</th>
                    <th className="px-4 py-3 font-medium">{t('approvals.columns.office')}</th>
                    {tab !== 'mine' && <th className="px-4 py-3 font-medium">{t('approvals.columns.requestedBy')}</th>}
                    {tab === 'history' ? (
                      <>
                        <th className="px-4 py-3 font-medium">{t('approvals.columns.decidedBy')}</th>
                        <th className="px-4 py-3 font-medium">{t('approvals.columns.decidedAt')}</th>
                      </>
                    ) : (
                      <th className="px-4 py-3 font-medium">{t('approvals.columns.requestedAt')}</th>
                    )}
                    <th className="px-4 py-3 text-right font-medium">{t('approvals.columns.amount')}</th>
                    {tab !== 'waiting' && <th className="px-4 py-3 font-medium">{t('approvals.columns.status')}</th>}
                    <th className="px-4 py-3 text-right font-medium">{t('approvals.columns.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((r) => (
                    <tr key={r.id} className="hover:bg-muted/30">
                      {tab === 'waiting' && (
                        <td className="px-4 py-3">
                          <Checkbox aria-label={t('approvals.select', { id: r.id })} checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} />
                        </td>
                      )}
                      <td className="px-4 py-3 font-medium">
                        <button type="button" className="text-left underline-offset-4 hover:underline" onClick={() => setParam('id', String(r.id))}>
                          {typeLabel(t, r.table_name)}
                        </button>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">{r.subject?.number ?? '—'}</td>
                      <td className="px-4 py-3">
                        <ActionBadge action={r.action} />
                      </td>
                      <td className="px-4 py-3">{r.location?.name ?? '—'}</td>
                      {tab !== 'mine' && <td className="px-4 py-3">{personName(r.requested_by)}</td>}
                      {tab === 'history' ? (
                        <>
                          <td className="px-4 py-3">{personName(r.decided_by)}</td>
                          <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">{r.decided_at ? shortDateTime(r.decided_at) : '—'}</td>
                        </>
                      ) : (
                        <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">{shortDateTime(r.requested_at)}</td>
                      )}
                      <td className="px-4 py-3 text-right font-medium whitespace-nowrap tabular-nums">{amountText(r.subject)}</td>
                      {tab !== 'waiting' && (
                        <td className="px-4 py-3">
                          <StatusBadge status={r.status} />
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          {actionsFor(r)}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>

      <ApprovalDetails
        id={openId}
        busy={busy}
        onClose={() => setParam('id', null)}
        onApprove={approve}
        onDecide={(id, decision) => setAsking({ id, decision })}
        onCancelRequest={(id) => cancel.mutate(id, { onSuccess: () => setParam('id', null) })}
      />
      <ReasonDialog
        open={!!asking}
        decision={asking?.decision ?? 'reject'}
        pending={decide.isPending}
        onCancel={() => setAsking(null)}
        onConfirm={confirmReason}
      />
    </div>
  );
}
