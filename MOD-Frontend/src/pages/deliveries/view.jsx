import { LedgerRef } from '@/components/ledger-ref';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Ban, Printer } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, longDate, pptText } from '@/lib/format';
import { Field, FormDialog } from '../setup/common';
import { StockStatus } from '../inventory/parts';
import { DeliveryStatus } from './list';

// A delivery (B16): who carried it, who received it, the pieces with their status now (a
// delivered piece may since have been sold), print the French delivery note, cancel.

function CancelDialog({ open, onClose, onConfirm, saving }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  return (
    <FormDialog open={open} title={t('delivery.cancelTitle')} description={t('delivery.cancelText')} onClose={onClose} saving={saving || !reason.trim()} saveLabel={t('delivery.cancel')} onSubmit={(e) => (e.preventDefault(), reason.trim() && onConfirm(reason.trim()))}>
      <Field id="cancel_reason" label={t('reception.reason')}>
        <Textarea id="cancel_reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

export default function DeliveryView() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const qc = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const key = ['deliveries', 'one', id];
  const q = useQuery({ queryKey: key, queryFn: async () => (await api(`/bullion/deliveries/${id}`)).data });
  const cancel = useMutation({
    mutationFn: (reason) => api(`/bullion/deliveries/${id}/cancel`, { method: 'POST', body: { reason } }),
    onSuccess: (res) => {
      qc.setQueryData(key, res.data);
      qc.invalidateQueries({ queryKey: ['deliveries', 'list'] });
      qc.invalidateQueries({ queryKey: ['stock'] });
      setCancelling(false);
      toast.success(t('delivery.cancelled'));
    },
  });
  const back = (
    <Link to="/bullion/inventory?tab=deliveries" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
      <ArrowLeft className="size-4" /> {t('delivery.title')}
    </Link>
  );
  if (q.isPending) return <Skeleton className="h-60" />;
  if (q.isError) return <div className="space-y-4">{back}<p className="text-muted-foreground">{t('delivery.notFound')}</p></div>;
  const d = q.data;
  const manage = can(user, 'bullion', 'bullion.stock.manage') && d.status === 'delivered';
  const sold = d.items.filter((i) => i.stock.status !== 'delivered').length;
  const details = [
    ['delivery.by', d.delivered_by.phone ? `${d.delivered_by.name} · ${d.delivered_by.phone}` : d.delivered_by.name],
    ['delivery.to', d.delivered_to.phone ? `${d.delivered_to.name} · ${d.delivered_to.phone}` : d.delivered_to.name],
    ['delivery.date', longDate(d.delivered_at)],
    ['reception.office', d.location.name],
    ['reception.remarks', d.remarks],
    ...(d.status === 'cancelled' ? [['reception.reason', d.cancel_reason]] : []),
  ];

  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">{d.delivery_no}</h1>
          <LedgerRef value={d.ledger_ref} />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <DeliveryStatus status={d.status} />
            <Badge variant="secondary">{t(`metal.${d.metal}`)}</Badge>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to={`/print/bullion/delivery-note/${d.id}`} target="_blank">
              <Printer /> {t('delivery.printNote')}
            </Link>
          </Button>
          {manage && (
            <Button variant="outline" className="text-destructive" disabled={sold > 0} title={sold ? t('delivery.soldPieces', { count: sold }) : undefined} onClick={() => setCancelling(true)}>
              <Ban /> {t('delivery.cancel')}
            </Button>
          )}
        </div>
      </div>
      {manage && sold > 0 && <p className="text-sm text-muted-foreground">{t('delivery.soldPieces', { count: sold })}</p>}

      <dl className="grid gap-x-8 gap-y-4 rounded-lg border bg-card p-5 sm:grid-cols-2 lg:grid-cols-3">
        {details.map(([k, v]) => (
          <div key={k}>
            <dt className="text-sm text-muted-foreground">{t(k)}</dt>
            <dd className="font-medium">{v || '—'}</dd>
          </div>
        ))}
      </dl>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('delivery.pieces')}</h2>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t('stock.col.code')}</th>
                <th className="px-3 py-2 font-medium">{t('delivery.reception')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('stock.col.gross')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('stock.col.purity')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('stock.col.fine')}</th>
                <th className="px-3 py-2 font-medium">{t('stock.col.status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {d.items.map((i) => (
                <tr key={i.id}>
                  <td className="px-3 py-2 font-medium">
                    <Link className="hover:underline" to={`/bullion/inventory/${i.stock.id}`}>
                      {i.stock.stock_code}
                    </Link>
                  </td>
                  <td className="px-3 py-2">{i.stock.reception ? `${i.stock.reception.reception_no} · ${t('bars.ref', { n: i.stock.reception.line_no })}` : '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{grams(i.stock.gross_weight_g)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{pptText(i.stock.purity_pct)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{grams(i.stock.fine_weight_g)}</td>
                  <td className="px-3 py-2">
                    <StockStatus status={i.stock.status} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t bg-muted/30 font-medium">
              <tr>
                <td className="px-3 py-2" colSpan={2}>
                  {t('delivery.pieceCount', { count: d.totals.pieces })}
                </td>
                <td className="px-3 py-2 text-right tabular-nums">{grams(d.totals.gross_weight_g)}</td>
                <td />
                <td className="px-3 py-2 text-right tabular-nums">{grams(d.totals.fine_weight_g)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <CancelDialog open={cancelling} onClose={() => setCancelling(false)} onConfirm={(r) => cancel.mutate(r)} saving={cancel.isPending} />
    </div>
  );
}
