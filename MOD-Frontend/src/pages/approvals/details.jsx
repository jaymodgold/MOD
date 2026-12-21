import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { shortDateTime } from '@/lib/format';
import { ActionBadge, StatusBadge } from './parts';
import { amountText, personName, typeLabel } from './labels';
import { useApproval } from './use-approvals';

/** Values in proposed changes can be anything; show them readably. */
function show(v) {
  if (v == null || v === '') return '—';
  if (typeof v === 'object' && 'from' in v && 'to' in v) return null; // shown as old → new
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function Changes({ changes }) {
  const { t } = useTranslation();
  const entries = Object.entries(changes ?? {});
  if (!entries.length) return <p className="text-sm text-muted-foreground">{t('approvals.details.noChanges')}</p>;
  return (
    <div className="overflow-hidden rounded-lg border">
      <table className="w-full text-sm">
        <thead className="bg-muted text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-4 py-2 font-medium">{t('approvals.details.field')}</th>
            <th className="px-4 py-2 font-medium">{t('approvals.details.old')}</th>
            <th className="px-4 py-2 font-medium">{t('approvals.details.new')}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {entries.map(([k, v]) => {
            const pair = v && typeof v === 'object' && 'from' in v && 'to' in v;
            return (
              <tr key={k}>
                <td className="px-4 py-2 font-medium">{k.replace(/_/g, ' ')}</td>
                <td className="px-4 py-2 text-muted-foreground">{pair ? <s>{show(v.from)}</s> : '—'}</td>
                <td className="px-4 py-2 break-all">{pair ? <mark className="rounded bg-warning-soft/60 px-1 font-medium text-warning">{show(v.to)}</mark> : show(v)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ApprovalDetails({ id, onClose, onDecide, onApprove, onReopen, onCancelRequest, busy }) {
  const { t } = useTranslation();
  const q = useApproval(id);
  const r = q.data;
  return (
    <Sheet open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="flex w-full flex-col gap-0 sm:max-w-[520px]">
        <SheetHeader className="border-b p-6">
          {r ? (
            <>
              <SheetTitle className="flex flex-wrap items-center gap-2 text-xl">
                {typeLabel(t, r.table_name)} {r.subject?.number}
                <ActionBadge action={r.action} />
              </SheetTitle>
              <SheetDescription>
                {t('approvals.details.requested', {
                  who: personName(r.requested_by),
                  office: r.location?.name ?? '—',
                  when: shortDateTime(r.requested_at),
                })}
              </SheetDescription>
            </>
          ) : (
            <>
              <SheetTitle className="sr-only">{t('approvals.details.loading')}</SheetTitle>
              <Skeleton className="h-7 w-64" />
            </>
          )}
        </SheetHeader>
        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          {r && (
            <>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg border bg-muted/40 p-4 text-sm">
                <div>
                  <dt className="text-muted-foreground">{t('approvals.details.party')}</dt>
                  <dd className="font-medium">{r.subject?.party ?? '—'}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.columns.amount')}</dt>
                  <dd className="font-medium tabular-nums">{amountText(r.subject)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.columns.status')}</dt>
                  <dd>
                    <StatusBadge status={r.status} />
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('approvals.details.approver')}</dt>
                  <dd className="font-medium">{t(`roles.${r.approver_role?.code}`, { defaultValue: r.approver_role?.name })}</dd>
                </div>
                {r.decision_note && (
                  <div className="col-span-2">
                    <dt className="text-muted-foreground">{t('approvals.details.note')}</dt>
                    <dd className="font-medium">{r.decision_note}</dd>
                  </div>
                )}
              </dl>
              <section className="space-y-2">
                <h3 className="text-base font-semibold">{t('approvals.details.changes')}</h3>
                <Changes changes={r.proposed_changes} />
              </section>
              {r.history?.length > 0 && (
                <section className="space-y-2">
                  <h3 className="font-semibold">{t('approvals.details.history')}</h3>
                  <ol className="space-y-2 text-sm">
                    {r.history.map((h, i) => (
                      <li key={i} className="flex justify-between gap-4">
                        <span>
                          {t(`approvals.events.${h.action}`, { defaultValue: h.action })} · {personName(h.user)}
                          {h.changes?.note && <span className="block text-muted-foreground">“{h.changes.note}”</span>}
                        </span>
                        <span className="whitespace-nowrap text-muted-foreground">{shortDateTime(h.created_at)}</span>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
            </>
          )}
        </div>
        {r && (r.can_decide || r.can_reopen || r.can_cancel) && (
          <SheetFooter className="flex-row justify-end gap-3 border-t px-6 py-4">
            {r.can_decide ? (
              <>
                <Button size="lg" variant="outline" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => onDecide(r.id, 'reject')}>
                  {t('approvals.buttons.reject')}
                </Button>
                <Button size="lg" variant="outline" disabled={busy} onClick={() => onDecide(r.id, 'return')}>
                  {t('approvals.buttons.return')}
                </Button>
                <Button size="lg" disabled={busy} onClick={() => onApprove(r.id)}>
                  {t('approvals.buttons.approve')}
                </Button>
              </>
            ) : r.can_reopen ? (
              <Button size="lg" variant="outline" disabled={busy} onClick={() => onReopen(r.id)}>
                {t('approvals.buttons.reopen')}
              </Button>
            ) : (
              <Button size="lg" variant="outline" disabled={busy} onClick={() => onCancelRequest(r.id)}>
                {t('approvals.buttons.cancelRequest')}
              </Button>
            )}
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}
