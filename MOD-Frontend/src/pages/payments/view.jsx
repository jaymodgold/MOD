import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Ban, Printer, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { dateTime, grams, money, pptText } from '@/lib/format';
import { Field, FormDialog } from '../setup/common';
import { Direction, PayStatus } from './parts';

// A payment (B4.2): details, approval state, allocations (removable while the payment is waiting
// or approved), the advance left, print receipt and cancel with a reason.

function CancelPayment({ open, onClose, onConfirm, saving }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  return (
    <FormDialog open={open} title={t('payments.cancelTitle')} description={t('payments.cancelText')} onClose={onClose} saving={saving || !reason.trim()} saveLabel={t('payments.cancel')} onSubmit={(e) => (e.preventDefault(), reason.trim() && onConfirm(reason.trim()))}>
      <Field id="cancel_reason" label={t('reception.reason')}>
        <Textarea id="cancel_reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

export default function PaymentView() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const qc = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const key = ['payments', 'one', id];
  const q = useQuery({ queryKey: key, queryFn: async () => (await api(`/bullion/payments/${id}`)).data });
  const after = (msg) => (res) => {
    if (res?.data) qc.setQueryData(key, res.data);
    qc.invalidateQueries({ queryKey: ['payments'] });
    qc.invalidateQueries({ queryKey: ['invoices'] });
    if (msg) toast.success(msg);
  };
  const remove = useMutation({ mutationFn: (allocId) => api(`/bullion/payments/${id}/allocations/${allocId}`, { method: 'DELETE' }), onSuccess: after(t('payments.allocRemoved')) });
  const cancel = useMutation({
    mutationFn: (reason) => api(`/bullion/payments/${id}/cancel`, { method: 'POST', body: { reason } }),
    onSuccess: (res) => (after(res.pending_approval ? t('payments.cancelPending') : t('payments.cancelled'))(res), setCancelling(false)),
  });
  const back = (
    <Link to="/bullion/payments" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
      <ArrowLeft className="size-4" /> {t('nav.payments')}
    </Link>
  );
  if (q.isPending) return <Skeleton className="h-60" />;
  if (q.isError) return <div className="space-y-4">{back}<p className="text-muted-foreground">{t('payments.notFound')}</p></div>;
  const p = q.data;
  const metal = p.method === 'metal';
  const manage = can(user, 'bullion', 'bullion.payment.manage') && ['pending', 'approved'].includes(p.status) && !p.approval_request?.action?.includes('cancel');
  const amt = (x, c = p.currency_code) => (metal ? `${grams(x)} g` : money(x, c));
  const details = [
    ['payments.who', p.party ? <Link key="p" className="hover:underline" to={`/bullion/parties/${p.party.id}`}>{p.party.name}</Link> : `${p.agent?.name} (${t('payments.agentTag')})`],
    ['payments.method', t(`payments.methods.${p.method}`)],
    [metal ? 'reception.metal' : 'payments.account', metal ? t(`metal.${p.metal}`) : p.account?.name],
    ['reception.office', p.location.name],
    ['payments.date', dateTime(p.paid_at)],
    ['payments.reference', p.reference_no],
    ...(p.bank_name ? [['payments.chequeBank', p.bank_name]] : []),
    ...(metal && p.metal_weight_g ? [['payments.weightIn', `${grams(p.metal_weight_g)} g · ${pptText(p.purity_pct)} ‰`]] : []),
    ['reception.remarks', p.remarks],
  ];
  const left = metal ? p.unallocated_weight_g : p.unallocated_amount;

  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">{p.payment_no}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <PayStatus status={p.status} />
            <Badge variant="secondary"><Direction direction={p.direction} /></Badge>
            {p.exceeds_limit && <Badge variant="outline" className="border-transparent bg-warning-soft text-warning">{t('payments.aboveLimitBadge')}</Badge>}
            {p.approval_request && <Badge variant="outline" className="border-transparent bg-warning-soft text-warning">{t('payments.waitingFinance')}</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to={`/print/bullion/payment/${p.id}`} target="_blank" rel="noreferrer">
              <Printer /> {t('payments.printReceipt')}
            </Link>
          </Button>
          {manage && (
            <Button variant="outline" className="text-destructive" onClick={() => setCancelling(true)}>
              <Ban /> {t('payments.cancel')}
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem] lg:items-start">
        <div className="space-y-6">
          <dl className="grid gap-x-8 gap-y-4 rounded-lg border bg-card p-5 sm:grid-cols-2 lg:grid-cols-3">
            {details.map(([k, val]) => (
              <div key={k}>
                <dt className="text-sm text-muted-foreground">{t(k)}</dt>
                <dd className="font-medium">{val || '—'}</dd>
              </div>
            ))}
          </dl>
          {p.party && (
            <section className="space-y-3">
              <h2 className="text-lg font-semibold">{t('payments.allocations')}</h2>
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full text-sm">
                  <thead className="bg-muted text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">{t('invoices.number')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('payments.thisPayment')}</th>
                      <th className="px-3 py-2 text-right font-medium">{t('payments.onInvoice')}</th>
                      <th className="px-3 py-2 font-medium">{t('invoices.paymentCol')}</th>
                      <th className="w-10" />
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {p.allocations.map((a) => (
                      <tr key={a.id}>
                        <td className="px-3 py-2">
                          <Link className="font-medium hover:underline" to={`/bullion/invoices/${a.invoice.id}`}>{a.invoice.invoice_no}</Link>
                          {a.invoice.invoice_type && a.invoice.invoice_type !== (p.direction === 'out' ? 'purchase' : 'sale') && <span className="ml-2 rounded bg-info/15 px-1.5 py-0.5 text-xs text-info">{t('payments.refund')}</span>}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{metal ? `${grams(a.weight_g)} g` : money(a.amount, p.currency_code)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{a.invoice_amount == null ? '—' : money(a.invoice_amount, a.invoice.currency_code)}</td>
                        <td className="px-3 py-2">{a.invoice.payment_status ? t(`invoices.payment.${a.invoice.payment_status}`) : '—'}</td>
                        <td className="px-1 py-1 text-right">
                          {manage && (
                            <Button variant="ghost" size="icon-sm" aria-label={t('payments.removeAlloc', { no: a.invoice.invoice_no })} disabled={remove.isPending} onClick={() => remove.mutate(a.id)}>
                              <Trash2 />
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!p.allocations.length && (
                      <tr>
                        <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">{t('payments.noAllocations')}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
        <aside className="space-y-3 rounded-lg border bg-card p-5">
          <h2 className="font-semibold">{t('invoices.summary')}</h2>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between gap-2 text-base font-semibold"><dt>{t('payments.amount')}</dt><dd className="tabular-nums">{amt(metal ? p.metal_fine_weight_g : p.amount)}</dd></div>
            {p.party && <div className="flex justify-between gap-2"><dt className="text-muted-foreground">{t('payments.allocatedSum')}</dt><dd className="tabular-nums">{amt(Number(metal ? p.metal_fine_weight_g : p.amount) - Number(left ?? 0))}</dd></div>}
            {p.party && <div className="flex justify-between gap-2"><dt className="text-muted-foreground">{t('payments.advance')}</dt><dd className="tabular-nums">{amt(left ?? 0)}</dd></div>}
            {p.created_by && <div className="flex justify-between gap-2"><dt className="text-muted-foreground">{t('payments.by')}</dt><dd>{p.created_by.first_name} {p.created_by.last_name}</dd></div>}
          </dl>
        </aside>
      </div>
      <CancelPayment open={cancelling} onClose={() => setCancelling(false)} onConfirm={(r) => cancel.mutate(r)} saving={cancel.isPending} />
    </div>
  );
}
