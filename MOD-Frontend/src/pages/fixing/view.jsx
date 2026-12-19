import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Ban, Plus, Printer, Trash2, Wand2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { dateTime, grams, longDate, money, rateText } from '@/lib/format';
import { Field, FormDialog } from '../setup/common';
import { GRAMS } from './alloc';
import { FixStatus } from './parts';

// A price fixing: details, invoices it fixes (add, auto-allocate the rest, remove while it counts),
// print confirmation, and cancel with a reason (allocated fixings go to Finance).

function Row({ label, children, strong }) {
  return (
    <div className={strong ? 'flex justify-between gap-2 text-base font-semibold' : 'flex justify-between gap-2'}>
      <dt className={strong ? '' : 'text-muted-foreground'}>{label}</dt>
      <dd className="tabular-nums">{children}</dd>
    </div>
  );
}

function CancelFixing({ open, onClose, onConfirm, saving }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  return (
    <FormDialog open={open} title={t('fixing.cancelTitle')} description={t('fixing.cancelText')} onClose={onClose} saving={saving || !reason.trim()} saveLabel={t('fixing.cancel')} onSubmit={(e) => (e.preventDefault(), reason.trim() && onConfirm(reason.trim()))}>
      <Field id="cancel_reason" label={t('reception.reason')}>
        <Textarea id="cancel_reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

function AddAllocation({ f, open, onClose, onSave, saving }) {
  const { t } = useTranslation();
  const [invoice, setInvoice] = useState('');
  const [g, setG] = useState('');
  const q = useQuery({
    queryKey: ['fixings', 'open-invoices', String(f.party.id), f.metal, f.fixing_type, String(f.location.id)],
    queryFn: async () => (await api(`/bullion/fixings/open-invoices?party_id=${f.party.id}&metal=${f.metal}&fixing_type=${f.fixing_type}&location_id=${f.location.id}&currency_code=${f.currency_code}`)).data,
    enabled: open,
  });
  const chosen = (q.data ?? []).find((i) => String(i.id) === invoice);
  const max = chosen ? Math.min(Number(chosen.open_g), Number(f.free_weight_g)) : 0;
  const ok = chosen && GRAMS.test(g) && Number(g) > 0 && Number(g) <= max;
  return (
    <FormDialog open={open} title={t('fixing.addAlloc')} onClose={onClose} saving={saving || !ok} saveLabel={t('fixing.addAlloc')} onSubmit={(e) => (e.preventDefault(), ok && onSave({ invoice_id: chosen.id, weight_g: g }))}>
      <Field id="alloc_invoice" label={t('invoices.number')} hint={q.data && !q.data.length ? t('fixing.noOpen') : undefined}>
        <Select value={invoice || undefined} onValueChange={(x) => x && (setInvoice(x), setG(String(Math.min(Number((q.data ?? []).find((i) => String(i.id) === x)?.open_g ?? 0), Number(f.free_weight_g)))))}>
          <SelectTrigger id="alloc_invoice" className="w-full">
            <SelectValue placeholder={t('fixing.pickInvoice')} />
          </SelectTrigger>
          <SelectContent position="popper">
            {(q.data ?? []).map((i) => (
              <SelectItem key={i.id} value={String(i.id)}>
                {i.invoice_no} · {t('fixing.openG', { g: grams(i.open_g) })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="alloc_g" label={t('payments.allocateG')} hint={chosen ? t('fixing.maxG', { g: grams(max) }) : undefined}>
        <Input id="alloc_g" inputMode="decimal" value={g} onChange={(e) => setG(e.target.value.replace(',', '.'))} />
      </Field>
    </FormDialog>
  );
}

export default function FixingView() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const qc = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const [adding, setAdding] = useState(false);
  const key = ['fixings', 'one', id];
  const q = useQuery({ queryKey: key, queryFn: async () => (await api(`/bullion/fixings/${id}`)).data });
  const after = (msg) => (res) => {
    if (res?.data) qc.setQueryData(key, res.data);
    qc.invalidateQueries({ queryKey: ['fixings', 'list'] });
    qc.invalidateQueries({ queryKey: ['fixings', 'open-invoices'] });
    qc.invalidateQueries({ queryKey: ['invoices'] });
    if (msg) toast.success(msg);
  };
  const add = useMutation({ mutationFn: (body) => api(`/bullion/fixings/${id}/allocations`, { method: 'POST', body }), onSuccess: (res) => (after(t('fixing.allocAdded'))(res), setAdding(false)) });
  const auto = useMutation({ mutationFn: () => api(`/bullion/fixings/${id}/auto-allocate`, { method: 'POST' }), onSuccess: after(t('fixing.autoDone')) });
  const remove = useMutation({ mutationFn: (allocId) => api(`/bullion/fixings/${id}/allocations/${allocId}`, { method: 'DELETE' }), onSuccess: after(t('payments.allocRemoved')) });
  const cancel = useMutation({
    mutationFn: (reason) => api(`/bullion/fixings/${id}/cancel`, { method: 'POST', body: { reason } }),
    onSuccess: (res) => (after(res.pending_approval ? t('fixing.cancelPending') : t('fixing.cancelled'))(res), setCancelling(false)),
  });
  const back = (
    <Link to="/bullion/fixing" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
      <ArrowLeft className="size-4" /> {t('nav.fixing')}
    </Link>
  );
  if (q.isPending) return <Skeleton className="h-60" />;
  if (q.isError) return <div className="space-y-4">{back}<p className="text-muted-foreground">{t('fixing.notFound')}</p></div>;
  const f = q.data;
  const c = f.currency_code;
  const manage = can(user, 'bullion', 'bullion.fixing.manage');
  const counting = ['open', 'partly_allocated', 'allocated'].includes(f.status) && !f.approval_request;
  const canAdd = manage && counting && Number(f.free_weight_g) > 0;
  const canCancel = manage && !['cancelled', 'rejected'].includes(f.status) && f.approval_request?.action !== 'cancel';
  const details = [
    ['invoices.party', <Link key="p" className="hover:underline" to={`/bullion/parties/${f.party.id}`}>{f.party.name}</Link>],
    ['fixing.side', t(`fixing.sides.${f.fixing_type}`)],
    ['reception.metal', t(`metal.${f.metal}`)],
    ['reception.office', f.location.name],
    ['fixing.dateTime', dateTime(f.fixed_at)],
    ['fixing.rate', rateText(f.rate_per_g, c)],
    ...(f.weight_type ? [['fixing.rateWeight', `${rateText(f.rate_typed, c)} / ${f.weight_type.name} (${grams(f.rate_weight_g)} g)`]] : []),
    ['reception.remarks', f.remarks],
  ];
  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">{f.fixing_no}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <FixStatus status={f.status} />
            <Badge variant="secondary">{t(`fixing.sides.${f.fixing_type}`)}</Badge>
            <Badge variant="secondary">{t(`metal.${f.metal}`)}</Badge>
            {f.approval_request && <Badge variant="outline" className="border-transparent bg-warning-soft text-warning">{t('payments.waitingFinance')}</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to={`/print/bullion/fixing/${f.id}`} target="_blank" rel="noreferrer">
              <Printer /> {t('fixing.print')}
            </Link>
          </Button>
          {canCancel && (
            <Button variant="outline" className="text-destructive" onClick={() => setCancelling(true)}>
              <Ban /> {t('fixing.cancel')}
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
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">{t('fixing.invoicesFixed')}</h2>
              {canAdd && (
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" disabled={auto.isPending} onClick={() => auto.mutate()}>
                    <Wand2 /> {t('fixing.autoAlloc')}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
                    <Plus /> {t('fixing.addAlloc')}
                  </Button>
                </div>
              )}
            </div>
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full text-sm">
                <thead className="bg-muted text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">{t('invoices.number')}</th>
                    <th className="px-3 py-2 font-medium">{t('invoices.date')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('fixing.thisG')}</th>
                    <th className="px-3 py-2 text-right font-medium">{t('payments.amount')}</th>
                    <th className="px-3 py-2 font-medium">{t('fixing.invoiceFixing')}</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {f.allocations.map((a) => (
                    <tr key={a.id}>
                      <td className="px-3 py-2">
                        <Link className="font-medium hover:underline" to={`/bullion/invoices/${a.invoice.id}`}>{a.invoice.invoice_no}</Link>
                      </td>
                      <td className="px-3 py-2">{longDate(a.invoice.invoice_date)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{grams(a.weight_g)} g</td>
                      <td className="px-3 py-2 text-right tabular-nums">{a.amount == null ? '—' : money(a.amount, c)}</td>
                      <td className="px-3 py-2">{t(`fixing.invStatus.${a.invoice.fixing_status}`)}</td>
                      <td className="px-1 py-1 text-right">
                        {manage && counting && (
                          <Button variant="ghost" size="icon-sm" aria-label={t('payments.removeAlloc', { no: a.invoice.invoice_no })} disabled={remove.isPending} onClick={() => remove.mutate(a.id)}>
                            <Trash2 />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!f.allocations.length && (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">{f.status === 'pending' ? t('fixing.waitingAlloc') : t('fixing.noAllocations')}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
        <aside className="space-y-3 rounded-lg border bg-card p-5">
          <h2 className="font-semibold">{t('invoices.summary')}</h2>
          <dl className="space-y-2 text-sm">
            <Row label={t('fixing.weight')}>{grams(f.weight_g)} g</Row>
            <Row label={t('payments.amount')} strong>{money(f.amount, c)}</Row>
            <Row label={t('fixing.allocatedG')}>{grams(f.allocated_weight_g ?? 0)} g</Row>
            <Row label={t('fixing.remainingG')}>{grams(f.free_weight_g)} g</Row>
            {f.created_by && <Row label={t('payments.by')}>{f.created_by.first_name} {f.created_by.last_name}</Row>}
          </dl>
        </aside>
      </div>
      <CancelFixing open={cancelling} onClose={() => setCancelling(false)} onConfirm={(r) => cancel.mutate(r)} saving={cancel.isPending} />
      {adding && <AddAllocation f={f} open={adding} onClose={() => setAdding(false)} onSave={(b) => add.mutate(b)} saving={add.isPending} />}
    </div>
  );
}
