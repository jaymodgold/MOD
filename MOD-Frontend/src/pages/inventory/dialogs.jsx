import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { grams, pctFromPpt, pptText } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Field, FormDialog } from '../setup/common';
import { Segmented } from '../rates/chart';
import { fineChange } from './stock';

// Pop-ups of the inventory: adjust one piece (correct weights or write off) and return held
// pieces to their owners. Both may wait for approval (area STOCK).

const GRAMS = /^\d+(\.\d{1,3})?$/;
const PPT = /^\d{1,4}(\.\d{1,2})?$/; // purity is typed in per mille (‰)
const clean = (x) => x.replace(',', '.');

export function AdjustDialog({ stock, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [v, setV] = useState({ kind: 'correct', gross: '', net: '', purity: '', reason: '' });
  const [errors, setErrors] = useState({});
  const set = (k) => (e) => setV((o) => ({ ...o, [k]: clean(e.target?.value ?? e) }));
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api(`/bullion/stock/${stock.id}/adjust`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success(t('stock.adjusted'));
      qc.invalidateQueries({ queryKey: ['stock'] });
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const correct = v.kind === 'correct';
  const delta = correct ? fineChange(stock, v) : null;
  const submit = (e) => {
    e.preventDefault();
    const fe = {};
    if (!v.reason.trim()) fe.reason = t('signIn.required');
    if (correct) {
      if (v.gross && !GRAMS.test(v.gross)) fe.gross = t('payments.badGrams');
      if (v.net && !GRAMS.test(v.net)) fe.net = t('payments.badGrams');
      if (v.purity && (!PPT.test(v.purity) || Number(v.purity) > 1000)) fe.purity = t('stock.badPct');
      if (!v.gross && !v.net && !v.purity) fe.gross = t('stock.needValue');
      const gross = Number(v.gross || stock.gross_weight_g);
      const net = Number(v.net || stock.net_weight_g);
      if (!fe.gross && !fe.net && Number.isFinite(gross) && Number.isFinite(net) && net > gross) fe.net = t('stock.netAboveGross');
    }
    setErrors(fe);
    if (Object.keys(fe).length) return;
    save.mutate({
      kind: v.kind,
      reason: v.reason.trim(),
      ...(correct && {
        ...(v.gross && { gross_weight_g: v.gross }),
        ...(v.net && { net_weight_g: v.net }),
        ...(v.purity && { purity_pct: pctFromPpt(v.purity) }),
      }),
    });
  };
  return (
    <FormDialog open title={t('stock.adjustTitle', { code: stock.stock_code })} description={t('stock.adjustDesc')} onClose={onClose} saving={save.isPending} saveLabel={t('stock.adjust')} onSubmit={submit}>
      <Field id="adj_kind" label={t('stock.kind')}>
        <Segmented label={t('stock.kind')} value={v.kind} onChange={(k) => setV((o) => ({ ...o, kind: k }))} options={[{ value: 'correct', label: t('stock.correct') }, { value: 'write_off', label: t('stock.writeOff') }]} />
      </Field>
      {correct ? (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="adj_gross" label={t('stock.newGross')} error={errors.gross} hint={t('stock.keep', { v: grams(stock.gross_weight_g) })}>
              <Input id="adj_gross" inputMode="decimal" value={v.gross} onChange={set('gross')} />
            </Field>
            <Field id="adj_net" label={t('stock.newNet')} error={errors.net} hint={t('stock.keep', { v: grams(stock.net_weight_g) })}>
              <Input id="adj_net" inputMode="decimal" value={v.net} onChange={set('net')} />
            </Field>
            <Field id="adj_purity" label={t('stock.newPurity')} error={errors.purity} hint={t('stock.keep', { v: pptText(stock.purity_pct) })}>
              <Input id="adj_purity" inputMode="decimal" value={v.purity} onChange={set('purity')} />
            </Field>
          </div>
          <div className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3 text-sm">
            <span className="text-muted-foreground">{t('stock.fineChange')}</span>
            <output aria-label={t('stock.fineChange')} className={cn('font-semibold tabular-nums', delta < 0 && 'text-destructive')}>
              {delta == null ? '—' : `${delta > 0 ? '+' : ''}${grams(delta)} g`}
            </output>
          </div>
        </>
      ) : (
        <p className="rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">{t('stock.writeOffNote', { fine: grams(stock.fine_weight_g) })}</p>
      )}
      <Field id="adj_reason" label={t('stock.reason')} error={errors.reason}>
        <Textarea id="adj_reason" value={v.reason} onChange={(e) => setV((o) => ({ ...o, reason: e.target.value }))} />
      </Field>
    </FormDialog>
  );
}

export function ReturnDialog({ ids, onClose, onDone }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState();
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api('/bullion/stock/returns', { method: 'POST', body }),
    onSuccess: () => {
      toast.success(t('stock.returned'));
      qc.invalidateQueries({ queryKey: ['stock'] });
      onDone?.();
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const submit = (e) => {
    e.preventDefault();
    if (!reason.trim()) return setError(t('signIn.required'));
    setError();
    save.mutate({ inventory_ids: ids, reason: reason.trim() });
  };
  return (
    <FormDialog open title={t('stock.returnTitle')} description={t('stock.returnDesc', { count: ids.length })} onClose={onClose} saving={save.isPending} saveLabel={t('stock.returnToOwner')} onSubmit={submit}>
      <Field id="ret_reason" label={t('stock.reason')} error={error}>
        <Textarea id="ret_reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}
