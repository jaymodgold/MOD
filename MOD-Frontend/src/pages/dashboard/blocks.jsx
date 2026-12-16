import { useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { usePhone } from '@/lib/use-media';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { amountText } from '../approvals/labels';
import { ReasonDialog } from '../approvals/parts';
import { useApprovalActions } from '../approvals/use-approvals';
import { shortDateTime } from '@/lib/format';

// Building blocks shared by the bullion and jewellery dashboards (Stitch design).

export function Panel({ title, action, children, className }) {
  return (
    <section className={cn('overflow-hidden rounded-lg border bg-card text-card-foreground shadow-sm', className)}>
      <div className="flex items-center justify-between gap-2 border-b px-5 py-4">
        <h2 className="text-base font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Empty({ children }) {
  return <p className="px-5 py-8 text-center text-sm text-muted-foreground">{children}</p>;
}

/** A figure card; `lines` = [{ key, text }] shows one line per currency. */
export function Stat({ label, lines, sub, large }) {
  const value = large ? 'text-2xl' : 'text-xl';
  return (
    <div className={cn('flex flex-col rounded-lg border bg-card text-card-foreground shadow-sm', large ? 'gap-1 p-5' : 'gap-1.5 p-4')}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {lines.length ? (
        lines.map((l) => (
          <p key={l.key} className={cn(value, 'font-semibold tracking-tight whitespace-nowrap tabular-nums')}>
            {l.text}
          </p>
        ))
      ) : (
        <p className={cn(value, 'font-semibold tracking-tight text-muted-foreground')}>—</p>
      )}
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

/**
 * "Waiting for your approval" (Stitch): Type, Number, Office, Requested by, Amount or weight, and
 * Approve / Reject on each row (Reject asks for the reason). Bullion shows "n of m shown",
 * jewellery a "View all" link and no office column.
 */
export function ApprovalsPanel({ module, approvals, className }) {
  const { t } = useTranslation();
  const phone = usePhone();
  const qc = useQueryClient();
  const { decide } = useApprovalActions();
  const [asking, setAsking] = useState(null);
  const rows = approvals.rows;
  const office = module === 'bullion';
  const done = () => qc.invalidateQueries({ queryKey: ['dashboard'] });
  return (
    <Panel
      className={className}
      title={t('dashboard.waiting')}
      action={
        office ? (
          <Link to={`/${module}/approvals`} className="text-xs font-medium text-muted-foreground hover:text-foreground">
            {t('dashboard.shown', { n: rows.length, total: approvals.total })}
          </Link>
        ) : (
          <Link to={`/${module}/approvals`} className="text-xs font-medium text-muted-foreground hover:text-foreground">
            {t('dashboard.viewAll')}
          </Link>
        )
      }
    >
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="px-4 py-2.5 font-medium">{t('dashboard.type')}</th>
                <th className="px-4 py-2.5 font-medium">{t('dashboard.number')}</th>
                {!phone && office && <th className="px-4 py-2.5 font-medium">{t('dashboard.office')}</th>}
                {!phone && <th className="px-4 py-2.5 font-medium">{t('dashboard.requestedBy')}</th>}
                <th className="px-4 py-2.5 text-right font-medium">{t(office ? 'dashboard.amountOrWeight' : 'dashboard.amount')}</th>
                <th className="px-4 py-2.5 text-right font-medium">{t('dashboard.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2.5">
                    <Link to={`/${module}/approvals?id=${r.id}`} className="font-medium hover:underline">
                      {t(`approvalTypes.${r.table_name}`, { defaultValue: r.table_name.replace(/_/g, ' ') })}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">{r.subject?.number ?? '—'}</td>
                  {!phone && office && <td className="px-4 py-2.5">{r.office ?? '—'}</td>}
                  {!phone && <td className="px-4 py-2.5">{r.requested_by ?? '—'}</td>}
                  <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">{amountText(r.subject)}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex justify-end gap-1.5">
                      <Button size="xs" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, decision: 'approve' }, { onSuccess: done })}>
                        {t('approvals.buttons.approve')}
                      </Button>
                      <Button size="xs" variant="outline" disabled={decide.isPending} onClick={() => setAsking({ id: r.id, decision: 'reject' })}>
                        {t('approvals.buttons.reject')}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>{t('dashboard.noApprovals')}</Empty>
      )}
      <ReasonDialog
        open={!!asking}
        decision={asking?.decision}
        pending={decide.isPending}
        onCancel={() => setAsking(null)}
        onConfirm={(note) => decide.mutate({ ...asking, note }, { onSuccess: () => (setAsking(null), done()) })}
      />
    </Panel>
  );
}

/** Office table; columns = [{ key, label, format }]. The total row is added up for display only. */
export function StockPanel({ rows, columns, sub, className }) {
  const { t } = useTranslation();
  const total = Object.fromEntries(columns.map((c) => [c.key, rows.reduce((sum, r) => sum + Number(r[c.key] ?? 0), 0)]));
  return (
    <Panel className={className} title={t('dashboard.stockByOffice')} action={sub && <span className="text-[11px] font-medium text-muted-foreground">{sub}</span>}>
      {rows.length ? (
        <table className="w-full">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 text-left font-medium">{t('dashboard.office')}</th>
              {columns.map((c) => (
                <th key={c.key} className="px-4 py-2.5 text-right font-medium">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={r.office}>
                <td className="px-4 py-2.5 font-medium">{r.office}</td>
                {columns.map((c) => (
                  <td key={c.key} className="px-4 py-2.5 text-right tabular-nums">
                    {c.format(r[c.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {rows.length > 1 && (
            <tfoot className="border-t-2 bg-muted/50 font-semibold">
              <tr>
                <td className="px-4 py-2.5">{t('dashboard.total')}</td>
                {columns.map((c) => (
                  <td key={c.key} className="px-4 py-2.5 text-right tabular-nums">
                    {c.format(total[c.key])}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      ) : (
        <Empty>{t('dashboard.noStock')}</Empty>
      )}
    </Panel>
  );
}

const STATUS_TONE = {
  ordered: 'bg-secondary text-secondary-foreground',
  received: 'bg-secondary text-secondary-foreground',
  in_progress: 'bg-warning-soft text-warning',
  sent: 'bg-info-soft text-info',
  ready: 'bg-info-soft text-info',
  completed: 'bg-secondary text-secondary-foreground',
};

export function DuePanel({ rows, today }) {
  const { t } = useTranslation();
  const phone = usePhone();
  const startOfToday = new Date(`${today}T00:00:00`);
  return (
    <Panel title={t('dashboard.due')}>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">{t('dashboard.number')}</th>
                {!phone && (
                  <>
                    <th className="px-4 py-2.5 font-medium">{t('dashboard.customer')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('dashboard.type')}</th>
                  </>
                )}
                <th className="px-4 py-2.5 font-medium">{t('dashboard.dueDate')}</th>
                <th className="px-4 py-2.5 text-right font-medium">{t('dashboard.status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => {
                const late = new Date(r.due) < startOfToday;
                return (
                  <tr key={`${r.kind}-${r.id}`}>
                    <td className="px-4 py-2.5 font-medium">
                      {r.number}
                      {phone && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {[r.customer, t(`dashboard.kind.${r.kind}`)].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </td>
                    {!phone && (
                      <>
                        <td className="px-4 py-2.5">{r.customer ?? '—'}</td>
                        <td className="px-4 py-2.5">{t(`dashboard.kind.${r.kind}`)}</td>
                      </>
                    )}
                    <td className={cn('px-4 py-2.5 whitespace-nowrap', late && 'text-destructive')}>{shortDateTime(r.due)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <Badge variant="outline" className={cn('border-transparent', late ? 'bg-destructive-soft text-destructive-soft-foreground' : STATUS_TONE[r.status])}>
                        {late ? t('dashboard.overdue') : t(`dashboard.statuses.${r.status}`, { defaultValue: r.status })}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>{t('dashboard.noDue')}</Empty>
      )}
    </Panel>
  );
}
