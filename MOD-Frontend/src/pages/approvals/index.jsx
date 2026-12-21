import { useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { usePhone } from '@/lib/use-media';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DateRange, FilterSelect } from '@/components/filters';
import { useOffice } from '@/layout/use-office';
import { relativeDateTime } from '@/lib/format';
import { ActionBadge, ReasonDialog, StatusBadge } from './parts';
import { amountText, personName, typeLabel } from './labels';
import { ApprovalDetails } from './details';
import { useApprovalActions, useApprovalList } from './use-approvals';

// Approvals from the Stitch designs ("MOD Gold — Approvals", "Approval details + reject",
// "Approvals history"), plus a "My requests" tab.

const STATUSES = { history: ['approved', 'returned', 'rejected', 'cancelled'], mine: ['pending', 'returned', 'approved', 'rejected', 'cancelled'] };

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
  const { decide, reopen, bulk, cancel } = useApprovalActions();
  const busy = decide.isPending || reopen.isPending || bulk.isPending || cancel.isPending;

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
    asking.decision === 'reopen'
      ? reopen.mutate({ id: asking.id, note }, { onSuccess: () => setAsking(null) }) // the request stays open in the side panel, waiting again
      : decide.mutate({ ...asking, note }, { onSuccess: () => (setAsking(null), setParam('id', null)) });

  const phone = usePhone();
  const actionsFor = (r) =>
    tab === 'waiting' ? (
          <>
            <Button size="xs" disabled={busy} onClick={() => approve(r.id)}>
              {t('approvals.buttons.approve')}
            </Button>
            <Button size="xs" variant="outline" disabled={busy} onClick={() => setAsking({ id: r.id, decision: 'return' })}>
              {t('approvals.buttons.return')}
            </Button>
            <Button size="xs" variant="outline" className="border-destructive text-destructive hover:bg-destructive-soft hover:text-destructive" disabled={busy} onClick={() => setAsking({ id: r.id, decision: 'reject' })}>
              {t('approvals.buttons.reject')}
            </Button>
          </>
        ) : tab === 'mine' && ['pending', 'returned'].includes(r.status) ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => cancel.mutate(r.id)}>
            {t('approvals.buttons.cancelRequest')}
          </Button>
        ) : (
          <Button size="xs" variant="ghost" onClick={() => setParam('id', String(r.id))}>
            {t('dashboard.open')}
          </Button>
        );
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t('nav.approvals')}</h1>

      <Tabs value={tab} onValueChange={switchTab}>
        <TabsList>
          <TabsTrigger value="waiting">
            {t('approvals.tabs.waiting')}
            {waiting.data ? ` (${waiting.data.total})` : ''}
          </TabsTrigger>
          <TabsTrigger value="history">{t('approvals.tabs.history')}</TabsTrigger>
          <TabsTrigger value="mine">{t('approvals.tabs.mine')}</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <FilterSelect
          label={t('approvals.filters.type')}
          value={f.table_name}
          onChange={(v) => setF((x) => ({ ...x, table_name: v }))}
          options={choices.types.map((v) => [v, typeLabel(t, v)])}
        />
        {!officeId && (
          <FilterSelect
            label={t('approvals.filters.office')}
            value={f.location_id}
            onChange={(v) => setF((x) => ({ ...x, location_id: v }))}
            options={choices.offices.map((o) => [o.id, o.name])}
          />
        )}
        {tab !== 'mine' && (
          <FilterSelect
            label={t('approvals.filters.requestedBy')}
            value={f.requested_by}
            onChange={(v) => setF((x) => ({ ...x, requested_by: v }))}
            options={choices.requesters.map((u) => [u.id, personName(u)])}
          />
        )}
        {tab !== 'waiting' && (
          <FilterSelect
            label={t('approvals.filters.status')}
            value={f.status}
            onChange={(v) => setF((x) => ({ ...x, status: v }))}
            options={STATUSES[tab].map((s) => [s, t(`approvals.statuses.${s}`)])}
          />
        )}
        {tab === 'history' && <DateRange from={f.from} to={f.to} onChange={(r) => setF((x) => ({ ...x, ...r }))} />}
      </div>

      {tab === 'waiting' && selected.size > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-lg border bg-card px-4 py-2.5 shadow-sm">
          <span className="font-medium">{t('approvals.selected', { count: selected.size })}</span>
          <Button disabled={busy} onClick={() => bulk.mutate([...selected], { onSuccess: () => setSelected(new Set()) })}>
            <Check /> {t('approvals.buttons.approveSelected')}
          </Button>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border bg-card shadow-sm">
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
                <thead className="bg-muted text-left text-xs text-muted-foreground">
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
                    {tab !== 'history' && <th className="px-4 py-3 text-right font-medium">{t('approvals.columns.amount')}</th>}
                    {tab !== 'waiting' && <th className="px-4 py-3 font-medium">{t('approvals.columns.status')}</th>}
                    {tab === 'history' && <th className="px-4 py-3 font-medium">{t('approvals.columns.reason')}</th>}
                    <th className="px-4 py-3 text-right font-medium">{t('approvals.columns.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((r) => (
                    <tr key={r.id}>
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
                        {tab === 'history' ? (
                          <span className="whitespace-nowrap">
                            {t(`approvals.actions.${r.action}`, { defaultValue: r.action })}
                            {amountText(r.subject) !== '—' && <span className="text-muted-foreground"> ({amountText(r.subject)})</span>}
                          </span>
                        ) : (
                          <ActionBadge action={r.action} />
                        )}
                      </td>
                      <td className="px-4 py-3">{r.location?.name ?? '—'}</td>
                      {tab !== 'mine' && <td className="px-4 py-3">{personName(r.requested_by)}</td>}
                      {tab === 'history' ? (
                        <>
                          <td className="px-4 py-3">{personName(r.decided_by)}</td>
                          <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">{r.decided_at ? relativeDateTime(r.decided_at) : '—'}</td>
                        </>
                      ) : (
                        <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">{relativeDateTime(r.requested_at)}</td>
                      )}
                      {tab !== 'history' && <td className="px-4 py-3 text-right font-medium whitespace-nowrap tabular-nums">{amountText(r.subject)}</td>}
                      {tab !== 'waiting' && (
                        <td className="px-4 py-3">
                          <StatusBadge status={r.status} />
                        </td>
                      )}
                      {tab === 'history' && <td className="max-w-56 truncate px-4 py-3 text-muted-foreground" title={r.decision_note ?? ''}>{r.decision_note ?? '—'}</td>}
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
        onReopen={(id) => setAsking({ id, decision: 'reopen' })}
        onCancelRequest={(id) => cancel.mutate(id, { onSuccess: () => setParam('id', null) })}
      />
      <ReasonDialog
        open={!!asking}
        decision={asking?.decision ?? 'reject'}
        pending={decide.isPending || reopen.isPending}
        onCancel={() => setAsking(null)}
        onConfirm={confirmReason}
      />
    </div>
  );
}
