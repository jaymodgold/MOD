import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Ban, Pencil } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, longDate, money, ounces, rate } from '@/lib/format';
import { Field, FormDialog } from '../setup/common';
import { LotStatus } from './list';

// A metal lot (B21): totals, the rate lines, and who it is shared with. Edit or cancel while open.

function CancelDialog({ open, onClose, onConfirm, saving }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  return (
    <FormDialog open={open} title={t('lot.cancelTitle')} description={t('lot.cancelText')} onClose={onClose} saving={saving || !reason.trim()} saveLabel={t('lot.cancel')} onSubmit={(e) => (e.preventDefault(), reason.trim() && onConfirm(reason.trim()))}>
      <Field id="cancel_reason" label={t('reception.reason')}>
        <Textarea id="cancel_reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

export default function LotView() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const qc = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const key = ['lots', 'one', id];
  const q = useQuery({ queryKey: key, queryFn: async () => (await api(`/bullion/metal-lots/${id}`)).data });
  const cancel = useMutation({
    mutationFn: (reason) => api(`/bullion/metal-lots/${id}/cancel`, { method: 'POST', body: { reason } }),
    onSuccess: (res) => {
      qc.setQueryData(key, res.data);
      qc.invalidateQueries({ queryKey: ['lots', 'list'] });
      setCancelling(false);
      toast.success(t('lot.cancelled'));
    },
  });
  const back = (
    <Link to="/bullion/metal-lots" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
      <ArrowLeft className="size-4" /> {t('lot.title')}
    </Link>
  );
  if (q.isPending) return <Skeleton className="h-60" />;
  if (q.isError) return <div className="space-y-4">{back}<p className="text-muted-foreground">{t('lot.notFound')}</p></div>;
  const l = q.data;
  const manage = can(user, 'bullion', 'bullion.lot.manage') && l.status === 'open';
  const cur = l.currency_code;
  const cards = [
    ['lot.oz', `${ounces(l.totals.weight_oz)} ${t('lot.ozShort')}`],
    ['lot.grams', `${grams(l.totals.weight_g)} g`],
    ['lot.avgRate', rate(l.totals.average_rate_per_oz, cur)],
    ['lot.value', money(l.totals.value, cur)],
    ['lot.linked', `${ounces(l.totals.linked_oz)} ${t('lot.ozShort')}`],
    ['lot.free', `${ounces(l.totals.free_oz)} ${t('lot.ozShort')}`],
  ];
  const details = [
    ['lot.date', longDate(l.lot_date)],
    ['reception.office', l.location.name],
    ['lot.currency', cur],
    ['reception.remarks', l.remarks],
    ...(l.status === 'cancelled' ? [['reception.reason', l.cancel_reason]] : []),
  ];
  const th = 'px-3 py-2 font-medium';
  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">{l.lot_no}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <LotStatus status={l.status} />
            <Badge variant="secondary">{t(`metal.${l.metal}`)}</Badge>
          </div>
        </div>
        {manage && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild>
              <Link to={`/bullion/metal-lots/${l.id}/edit`}>
                <Pencil /> {t('lot.edit')}
              </Link>
            </Button>
            <Button variant="outline" className="text-destructive" onClick={() => setCancelling(true)}>
              <Ban /> {t('lot.cancel')}
            </Button>
          </div>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {cards.map(([k, val]) => (
          <div key={k} className="rounded-lg border bg-card p-4 shadow-sm">
            <p className="text-xs text-muted-foreground">{t(k)}</p>
            <p className="mt-1 text-lg font-semibold tabular-nums">{val}</p>
          </div>
        ))}
      </div>

      <dl className="grid gap-x-8 gap-y-4 rounded-lg border bg-card p-5 sm:grid-cols-2 lg:grid-cols-4">
        {details.map(([k, val]) => (
          <div key={k}>
            <dt className="text-sm text-muted-foreground">{t(k)}</dt>
            <dd className="font-medium">{val || '—'}</dd>
          </div>
        ))}
      </dl>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('lot.rates')}</h2>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>#</th>
                <th className={`${th} text-right`}>{t('lot.oz')}</th>
                <th className={`${th} text-right`}>{t('lot.rate')}</th>
                <th className={`${th} text-right`}>{t('lot.value')}</th>
                <th className={th}>{t('lot.note')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {l.lines.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2 text-muted-foreground">{r.line_no}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{ounces(r.weight_oz)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{rate(r.rate_per_oz, cur)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(Number(r.weight_oz) * Number(r.rate_per_oz), cur)}</td>
                  <td className="px-3 py-2">{r.note || '—'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t bg-muted/30 font-medium">
              <tr>
                <td className="px-3 py-2">{t('lot.totals')}</td>
                <td className="px-3 py-2 text-right tabular-nums">{ounces(l.totals.weight_oz)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{rate(l.totals.average_rate_per_oz, cur)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{money(l.totals.value, cur)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('lot.shares')}</h2>
        {l.parties.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('lot.noParties')}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>{t('lot.party')}</th>
                  <th className={`${th} text-right`}>{t('lot.partyShare')}</th>
                  <th className={`${th} text-right`}>{t('lot.partyShareG')}</th>
                  <th className={th}>{t('lot.note')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {l.parties.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2 font-medium">
                      <Link className="hover:underline" to={`/bullion/parties/${p.party.id}`}>
                        {p.party.name}
                      </Link>
                      <span className="text-muted-foreground"> · {p.party.party_code}</span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{ounces(p.weight_oz)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{grams(p.weight_g)}</td>
                    <td className="px-3 py-2">{p.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <CancelDialog open={cancelling} onClose={() => setCancelling(false)} onConfirm={(r) => cancel.mutate(r)} saving={cancel.isPending} />
    </div>
  );
}
