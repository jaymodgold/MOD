import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, PackageCheck, Printer, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { dateTime, grams } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Field, FormDialog } from '../setup/common';
import { TransferState } from './parts';
import { canCancel, canReceive, difference, noteHref } from './rules';

// Transfer page (Stitch "MOD Gold — Confirm transfer arrival"): the piece, offices, weights and
// state; the receiving Inventory Manager confirms arrival with the reweighed weight, the sending
// office may stop it before it arrives; print its delivery note.

const GRAMS = /^\d+(\.\d{1,3})?$/;

function ReceiveDialog({ tr, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [weight, setWeight] = useState(String(tr.weight_g ?? ''));
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState();
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api(`/bullion/stock/transfers/${tr.id}/receive`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success(t('transfer.received'));
      qc.invalidateQueries({ queryKey: ['stock'] });
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const diff = GRAMS.test(weight) ? Math.round((Number(weight) - Number(tr.weight_g)) * 1000) / 1000 : null;
  const submit = (e) => {
    e.preventDefault();
    if (!GRAMS.test(weight)) return setError(t('transfer.badGrams'));
    setError();
    save.mutate({ received_weight_g: weight, remarks: remarks.trim() || null });
  };
  return (
    <FormDialog open title={t('transfer.receiveTitle', { code: tr.stock.stock_code })} description={t('transfer.receiveDesc')} onClose={onClose} saving={save.isPending} saveLabel={t('transfer.receive')} onSubmit={submit}>
      <Field id="rcv_weight" label={t('transfer.receivedWeight')} error={error} hint={`${t('transfer.sentG')}: ${grams(tr.weight_g)} g`}>
        <Input id="rcv_weight" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value.replace(',', '.'))} />
      </Field>
      <div className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3 text-sm">
        <span className="text-muted-foreground">{t('transfer.diff')}</span>
        <output aria-label={t('transfer.diff')} className={cn('font-semibold tabular-nums', diff < 0 && 'text-destructive')}>
          {diff == null ? '—' : `${diff > 0 ? '+' : ''}${grams(diff)} g`}
        </output>
      </div>
      <Field id="rcv_remarks" label={t('transfer.remarks')}>
        <Textarea id="rcv_remarks" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

function CancelDialog({ tr, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState();
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api(`/bullion/stock/transfers/${tr.id}/cancel`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success(t('transfer.cancelled'));
      qc.invalidateQueries({ queryKey: ['stock'] });
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const submit = (e) => {
    e.preventDefault();
    if (!reason.trim()) return setError(t('signIn.required'));
    setError();
    save.mutate({ reason: reason.trim() });
  };
  return (
    <FormDialog open title={t('transfer.cancelTitle', { code: tr.stock.stock_code })} description={t('transfer.cancelDesc')} onClose={onClose} saving={save.isPending} saveLabel={t('transfer.cancel')} onSubmit={submit}>
      <Field id="cnl_reason" label={t('transfer.reason')} error={error}>
        <Textarea id="cnl_reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

function Item({ label, children }) {
  return (
    <div className="space-y-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{children ?? '—'}</dd>
    </div>
  );
}

export default function TransferPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { user } = useAuth();
  const [dialog, setDialog] = useState(null);
  const q = useQuery({ queryKey: ['stock', 'transfer', id], queryFn: async () => (await api(`/bullion/stock/transfers/${id}`)).data });
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <p className="text-sm text-destructive">{q.error.message}</p>;
  const tr = q.data;
  const d = difference(tr);
  return (
    <div className="space-y-6">
      <Link to="/bullion/transfers" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {t('transfer.back')}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">
            {tr.stock.stock_code} · {tr.from.code} → {tr.to.code}
          </h1>
          <TransferState state={tr.state} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to={noteHref([tr.id])} target="_blank" rel="noreferrer">
              <Printer /> {t('transfer.printNote')}
            </Link>
          </Button>
          {canCancel(user, tr) && (
            <Button variant="outline" onClick={() => setDialog('cancel')}>
              <XCircle /> {t('transfer.cancel')}
            </Button>
          )}
          {canReceive(user, tr) && (
            <Button onClick={() => setDialog('receive')}>
              <PackageCheck /> {t('transfer.receive')}
            </Button>
          )}
        </div>
      </div>
      {tr.state === 'waiting_approval' && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm">{t('transfer.waitingNote')}</p>}
      <section className="rounded-lg border bg-card p-5 shadow-sm">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Item label={t('transfer.piece')}>
            <Link className="hover:underline" to={`/bullion/inventory/${tr.stock.id}`}>
              {tr.stock.stock_code}
            </Link>
          </Item>
          <Item label={t('transfer.type')}>{`${t(`stock.metals.${tr.stock.metal}`)} · ${t(`stock.types.${tr.stock.item_type}`)}`}</Item>
          <Item label={t('transfer.from')}>{`${tr.from.name} (${tr.from.code})`}</Item>
          <Item label={t('transfer.to')}>{`${tr.to.name} (${tr.to.code})`}</Item>
          <Item label={t('transfer.shippingParty')}>{tr.carrier && (tr.carrier.phone ? `${tr.carrier.name} · ${tr.carrier.phone}` : tr.carrier.name)}</Item>
          <Item label={t('transfer.sentAt')}>{dateTime(tr.moved_at)}</Item>
          <Item label={t('transfer.receivedAt')}>{tr.received_at && dateTime(tr.received_at)}</Item>
          <Item label={t('transfer.sentG')}>{tr.weight_g != null && `${grams(tr.weight_g)} g`}</Item>
          <Item label={t('transfer.receivedG')}>{tr.received_weight_g != null && `${grams(tr.received_weight_g)} g`}</Item>
          <Item label={t('transfer.diff')}>{d != null && <span className={cn(d < 0 && 'text-destructive')}>{grams(d)} g</span>}</Item>
          <Item label={t('transfer.remarks')}>{tr.remarks}</Item>
        </dl>
      </section>
      {dialog === 'receive' && <ReceiveDialog tr={tr} onClose={() => setDialog(null)} />}
      {dialog === 'cancel' && <CancelDialog tr={tr} onClose={() => setDialog(null)} />}
    </div>
  );
}
