import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { usePhone } from '@/lib/use-media';
import { Badge } from '@/components/ui/badge';
import { shortDateTime } from '@/lib/format';

// Building blocks shared by the bullion and jewellery dashboards (Stitch design).

export function Panel({ title, action, children, className }) {
  return (
    <section className={cn('overflow-hidden rounded-xl border bg-card text-card-foreground shadow-xs', className)}>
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
export function Stat({ label, lines, sub }) {
  return (
    <div className="rounded-xl border bg-card p-5 text-card-foreground shadow-xs">
      <p className="text-sm text-muted-foreground">{label}</p>
      {lines.length ? (
        lines.map((l) => (
          <p key={l.key} className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
            {l.text}
          </p>
        ))
      ) : (
        <p className="mt-1 text-2xl font-semibold tracking-tight text-muted-foreground">—</p>
      )}
      {sub && <p className="mt-1 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

export function ApprovalsPanel({ module, approvals }) {
  const { t } = useTranslation();
  const phone = usePhone();
  const rows = approvals.rows;
  return (
    <Panel
      title={t('dashboard.waiting')}
      action={
        <Link to={`/${module}/approvals`} className="text-sm text-muted-foreground hover:text-foreground">
          {t('dashboard.viewAll')}
          {approvals.total > rows.length ? ` (${approvals.total})` : ''}
        </Link>
      }
    >
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-medium">{t('dashboard.type')}</th>
                {!phone && (
                  <>
                    <th className="px-5 py-3 font-medium">{t('dashboard.office')}</th>
                    <th className="px-5 py-3 font-medium">{t('dashboard.requestedBy')}</th>
                    <th className="px-5 py-3 font-medium">{t('dashboard.requestedAt')}</th>
                  </>
                )}
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-5 py-3 font-medium">
                    {t(`approvalTypes.${r.table_name}`, { defaultValue: r.table_name.replace(/_/g, ' ') })}
                    {r.summary && <span className="block text-xs font-normal text-muted-foreground">{r.summary}</span>}
                    {phone && (
                      <span className="block text-xs font-normal text-muted-foreground">
                        {[r.office, r.requested_by, shortDateTime(r.requested_at)].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </td>
                  {!phone && (
                    <>
                      <td className="px-5 py-3">{r.office ?? '—'}</td>
                      <td className="px-5 py-3">{r.requested_by ?? '—'}</td>
                      <td className="px-5 py-3 whitespace-nowrap text-muted-foreground">{shortDateTime(r.requested_at)}</td>
                    </>
                  )}
                  <td className="px-5 py-3 text-right">
                    <Link to={`/${module}/approvals?id=${r.id}`} className="font-medium underline-offset-4 hover:underline">
                      {t('dashboard.open')}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Empty>{t('dashboard.noApprovals')}</Empty>
      )}
    </Panel>
  );
}

/** Office table; columns = [{ key, label, format }]. The total row is added up for display only. */
export function StockPanel({ rows, columns, sub }) {
  const { t } = useTranslation();
  const total = Object.fromEntries(columns.map((c) => [c.key, rows.reduce((sum, r) => sum + Number(r[c.key] ?? 0), 0)]));
  return (
    <Panel title={t('dashboard.stockByOffice')} action={sub && <span className="text-xs text-muted-foreground">{sub}</span>}>
      {rows.length ? (
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className="px-5 py-3 text-left font-medium">{t('dashboard.office')}</th>
              {columns.map((c) => (
                <th key={c.key} className="px-5 py-3 text-right font-medium">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={r.office}>
                <td className="px-5 py-3 font-medium">{r.office}</td>
                {columns.map((c) => (
                  <td key={c.key} className="px-5 py-3 text-right tabular-nums">
                    {c.format(r[c.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {rows.length > 1 && (
            <tfoot className="border-t-2 bg-muted/50 font-semibold">
              <tr>
                <td className="px-5 py-3">{t('dashboard.total')}</td>
                {columns.map((c) => (
                  <td key={c.key} className="px-5 py-3 text-right tabular-nums">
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
  in_progress: 'bg-warning/15 text-warning',
  sent: 'bg-info/15 text-info',
  ready: 'bg-success/15 text-success',
};

export function DuePanel({ rows, today }) {
  const { t } = useTranslation();
  const phone = usePhone();
  const startOfToday = new Date(`${today}T00:00:00`);
  return (
    <Panel title={t('dashboard.due')}>
      {rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-muted-foreground">
              <tr>
                <th className="px-5 py-3 font-medium">{t('dashboard.number')}</th>
                {!phone && (
                  <>
                    <th className="px-5 py-3 font-medium">{t('dashboard.customer')}</th>
                    <th className="px-5 py-3 font-medium">{t('dashboard.type')}</th>
                  </>
                )}
                <th className="px-5 py-3 font-medium">{t('dashboard.dueDate')}</th>
                <th className="px-5 py-3 text-right font-medium">{t('dashboard.status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => {
                const late = new Date(r.due) < startOfToday;
                return (
                  <tr key={`${r.kind}-${r.id}`}>
                    <td className="px-5 py-3 font-medium">
                      {r.number}
                      {phone && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {[r.customer, t(`dashboard.kind.${r.kind}`)].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </td>
                    {!phone && (
                      <>
                        <td className="px-5 py-3">{r.customer ?? '—'}</td>
                        <td className="px-5 py-3">{t(`dashboard.kind.${r.kind}`)}</td>
                      </>
                    )}
                    <td className={cn('px-5 py-3 whitespace-nowrap', late && 'text-destructive')}>{shortDateTime(r.due)}</td>
                    <td className="px-5 py-3 text-right">
                      <Badge variant="outline" className={cn('border-transparent', late ? 'bg-destructive/10 text-destructive' : STATUS_TONE[r.status])}>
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
