import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { grams } from '@/lib/format';
import { Field, FormDialog } from '../setup/common';
import { Segmented } from '../rates/chart';

// Adjust a jewellery stock record (pop-up): correct gross/net (and purity on a tagged piece, the
// counted pieces on a weight lot) or write it off, with a reason. May wait for Inventory Manager.

const GRAMS = /^\d+(\.\d{1,3})?$/;
const PCT = /^\d{1,3}(\.\d{1,3})?$/;
const INT = /^\d+$/;
const clean = (x) => x.replace(',', '.');

export function JAdjustDialog({ stock, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const tagged = stock.tracking === 'tagged';
  const [v, setV] = useState({ kind: 'correct', gross: '', net: '', purity: '', quantity: '', reason: '' });
  const [errors, setErrors] = useState({});
  const set = (k) => (e) => setV((o) => ({ ...o, [k]: clean(e.target.value) }));
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api(`/jewellery/stock/${stock.id}/adjust`, { method: 'POST', body }),
    onSuccess: (res) => {
      toast.success(res?.data?.movements?.some((m) => m.status === 'pending') ? t('jstock.adjustWaiting') : t('stock.adjusted'));
      qc.invalidateQueries({ queryKey: ['jstock'] });
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const correct = v.kind === 'correct';
  const submit = (e) => {
    e.preventDefault();
    const fe = {};
    if (!v.reason.trim()) fe.reason = t('signIn.required');
    if (correct) {
      if (v.gross && !GRAMS.test(v.gross)) fe.gross = t('payments.badGrams');
      if (v.net && !GRAMS.test(v.net)) fe.net = t('payments.badGrams');
      if (v.purity && (!PCT.test(v.purity) || Number(v.purity) > 100)) fe.purity = t('stock.badPct');
      if (v.quantity && !INT.test(v.quantity)) fe.quantity = t('jstock.badQuantity');
      if (!v.gross && !v.net && !v.purity && !v.quantity) fe.gross = t('stock.needValue');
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
        ...(tagged && v.purity && { purity_pct: v.purity }),
        ...(!tagged && v.quantity && { quantity: Number(v.quantity) }),
      }),
    });
  };
  const name = stock.tag_no ?? `${stock.jewellery_category.name} ${stock.purity_name}`;
  return (
    <FormDialog open title={t('jstock.adjustTitle', { name })} description={t('jstock.adjustDesc')} onClose={onClose} saving={save.isPending} saveLabel={t('stock.adjust')} onSubmit={submit}>
      <Field id="jadj_kind" label={t('stock.kind')}>
        <Segmented label={t('stock.kind')} value={v.kind} onChange={(k) => setV((o) => ({ ...o, kind: k }))} options={[{ value: 'correct', label: t('stock.correct') }, { value: 'write_off', label: t('stock.writeOff') }]} />
      </Field>
      {correct ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id="jadj_gross" label={t('stock.newGross')} error={errors.gross} hint={t('stock.keep', { v: grams(stock.gross_weight_g) })}>
            <Input id="jadj_gross" inputMode="decimal" value={v.gross} onChange={set('gross')} />
          </Field>
          <Field id="jadj_net" label={t('stock.newNet')} error={errors.net} hint={t('stock.keep', { v: grams(stock.net_weight_g) })}>
            <Input id="jadj_net" inputMode="decimal" value={v.net} onChange={set('net')} />
          </Field>
          {tagged ? (
            <Field id="jadj_purity" label={t('stock.newPurity')} error={errors.purity} hint={t('stock.keep', { v: stock.purity_pct })}>
              <Input id="jadj_purity" inputMode="decimal" value={v.purity} onChange={set('purity')} />
            </Field>
          ) : (
            <Field id="jadj_qty" label={t('jstock.countedPieces')} error={errors.quantity} hint={t('stock.keep', { v: stock.quantity ?? 0 })}>
              <Input id="jadj_qty" inputMode="numeric" value={v.quantity} onChange={set('quantity')} />
            </Field>
          )}
        </div>
      ) : (
        <p className="rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive">{t('jstock.writeOffNote', { net: grams(stock.net_weight_g) })}</p>
      )}
      <Field id="jadj_reason" label={t('stock.reason')} error={errors.reason}>
        <Textarea id="jadj_reason" value={v.reason} onChange={(e) => setV((o) => ({ ...o, reason: e.target.value }))} />
      </Field>
    </FormDialog>
  );
}
