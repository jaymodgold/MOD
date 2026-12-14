import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, CheckCircle2, Plus, Trash2, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/auth/use-auth';
import { api } from '@/lib/api';
import { grams, longDate, money } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Field, FormDialog } from '../setup/common';
import { JobStatus } from './parts';
import { blankRow, canLink, canManage, outFine, rowFine, rowOk, toOutput } from './rules';

// Refining job (Stitch "MOD Gold — Refining job"): what went in, what came out (editable rows
// while open, with in/out/loss per metal), Complete or Cancel, and the refinery fee invoice.

const r3 = (n) => Math.round(n * 1000) / 1000;
const g = (v) => (v == null ? '—' : grams(v));
const clean = (v) => v.replace(',', '.');

function Small({ id, value, onChange, options, label }) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger id={id} aria-label={label} className="h-8 w-full min-w-24">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function CancelDialog({ job, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState();
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api(`/bullion/processes/${job.id}/cancel`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success(t('refining.cancelled'));
      qc.invalidateQueries({ queryKey: ['processes'] });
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
    <FormDialog open title={t('refining.cancelTitle', { no: job.process_no })} description={t('refining.cancelDesc')} onClose={onClose} saving={save.isPending} saveLabel={t('refining.cancel')} onSubmit={submit}>
      <Field id="job_reason" label={t('refining.reason')} error={error}>
        <Textarea id="job_reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

function FeeDialog({ job, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [pick, setPick] = useState(job.fee_invoice ? String(job.fee_invoice.id) : '');
  const [error, setError] = useState();
  const q = new URLSearchParams({ invoice_type: 'purchase', page_size: '200', ...(job.refinery && { party_id: String(job.refinery.id) }) });
  const invoices = useQuery({ queryKey: ['invoices', 'fee-only', job.refinery?.id ?? null], queryFn: async () => (await api(`/bullion/invoices?${q}`)).data.filter((i) => i.metal == null && i.status !== 'cancelled') });
  const save = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api(`/bullion/processes/${job.id}/fee-invoice`, { method: 'PATCH', body }),
    onSuccess: () => {
      toast.success(t('refining.linked'));
      qc.invalidateQueries({ queryKey: ['processes'] });
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const submit = (e) => {
    e.preventDefault();
    if (!pick) return setError(t('signIn.required'));
    save.mutate({ service_invoice_id: Number(pick) });
  };
  const list = invoices.data ?? [];
  return (
    <FormDialog open title={t('refining.feeTitle')} description={t('refining.feeDesc')} onClose={onClose} saving={save.isPending} onSubmit={submit}>
      {invoices.isSuccess && !list.length ? (
        <p className="text-sm text-muted-foreground">{t('refining.noFeeInvoices')}</p>
      ) : (
        <Field id="fee_invoice" label={t('refining.feeInvoice')} error={error}>
          <Select value={pick || undefined} onValueChange={(v) => v && setPick(v)}>
            <SelectTrigger id="fee_invoice" className="w-full">
              <SelectValue placeholder={t('refining.pickInvoice')} />
            </SelectTrigger>
            <SelectContent position="popper">
              {list.map((i) => (
                <SelectItem key={i.id} value={String(i.id)}>
                  {i.invoice_no} · {i.party?.name ?? ''} · {money(i.total_amount, i.currency_code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
    </FormDialog>
  );
}

function Outputs({ job, metal }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [rows, setRows] = useState(() => [blankRow(metal)]);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState();
  const complete = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api(`/bullion/processes/${job.id}/complete`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success(t('refining.completed'));
      qc.invalidateQueries({ queryKey: ['processes'] });
      qc.invalidateQueries({ queryKey: ['stock'] });
    },
    onError: (e) => toast.error(e.message),
  });
  const separation = job.process_type === 'silver_separation';
  const metals = separation ? ['gold', 'silver'] : [metal];
  const set = (i, k) => (v) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: typeof v === 'string' ? v : clean(v.target.value) } : r)));
  const fine = outFine(rows);
  const inFine = Number(job.input_fine_weight_g ?? 0);
  const submit = () => {
    if (!rows.length) return setError(t('refining.noOutputs'));
    const bad = rows.findIndex((r) => !rowOk(r));
    if (bad >= 0) return setError(t('refining.badRow', { n: bad + 1 }));
    if ((fine[metal] ?? 0) > inFine) return setError(t('refining.outAboveIn'));
    setError();
    complete.mutate({ outputs: rows.map(toOutput), remarks: remarks.trim() || null });
  };
  return (
    <section aria-label={t('refining.comingOut')} className="space-y-4 rounded-xl border bg-card p-5 shadow-xs">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{t('refining.comingOut')}</h2>
        <Button type="button" size="sm" variant="outline" onClick={() => setRows((rs) => [...rs, blankRow(metal)])}>
          <Plus /> {t('refining.addBar')}
        </Button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-2 pr-2 font-medium">#</th>
              <th className="py-2 pr-2 font-medium">{t('refining.metal')}</th>
              <th className="py-2 pr-2 font-medium">{t('refining.itemType')}</th>
              <th className="py-2 pr-2 font-medium">{t('refining.gross')}</th>
              <th className="py-2 pr-2 font-medium">{t('refining.net')}</th>
              <th className="py-2 pr-2 font-medium">{t('refining.purity')}</th>
              <th className="py-2 pr-2 font-medium">{t('refining.serial')}</th>
              <th className="py-2 pr-2 font-medium">{t('refining.refiner')}</th>
              <th className="py-2 pr-2 text-right font-medium">{t('refining.fine')}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="align-top">
                <td className="py-1.5 pr-2 pt-3">{i + 1}</td>
                <td className="py-1.5 pr-2">
                  {separation ? <Small label={`${t('refining.metal')} ${i + 1}`} value={r.metal} onChange={set(i, 'metal')} options={metals.map((m) => [m, t(`stock.metals.${m}`)])} /> : <span className="inline-block pt-1.5">{t(`stock.metals.${r.metal}`)}</span>}
                </td>
                <td className="py-1.5 pr-2">
                  <Small label={`${t('refining.itemType')} ${i + 1}`} value={r.item_type} onChange={set(i, 'item_type')} options={['bar', 'scrap'].map((x) => [x, t(`stock.types.${x}`)])} />
                </td>
                <td className="py-1.5 pr-2">
                  <Input className="h-8 w-28" inputMode="decimal" aria-label={`${t('refining.gross')} ${i + 1}`} value={r.gross} onChange={set(i, 'gross')} />
                </td>
                <td className="py-1.5 pr-2">
                  <Input className="h-8 w-28" inputMode="decimal" placeholder={t('refining.netHint')} aria-label={`${t('refining.net')} ${i + 1}`} value={r.net} onChange={set(i, 'net')} />
                </td>
                <td className="py-1.5 pr-2">
                  <Input className="h-8 w-20" inputMode="decimal" aria-label={`${t('refining.purity')} ${i + 1}`} value={r.purity} onChange={set(i, 'purity')} />
                </td>
                <td className="py-1.5 pr-2">
                  <Input className="h-8 w-28" aria-label={`${t('refining.serial')} ${i + 1}`} value={r.serial} onChange={(e) => set(i, 'serial')(e.target.value)} />
                </td>
                <td className="py-1.5 pr-2">
                  <Input className="h-8 w-32" aria-label={`${t('refining.refiner')} ${i + 1}`} value={r.refiner} onChange={(e) => set(i, 'refiner')(e.target.value)} />
                </td>
                <td className="py-1.5 pr-2 pt-3 text-right tabular-nums">{rowFine(r) == null ? '—' : grams(rowFine(r))}</td>
                <td className="py-1.5">
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={t('refining.removeRow', { n: i + 1 })} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                    <Trash2 />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="space-y-1 rounded-lg bg-muted/50 px-4 py-3 text-sm" aria-label={t('refining.comingOut')} role="status">
        <p className={cn('tabular-nums', (fine[metal] ?? 0) > inFine && 'text-destructive')}>
          {t('refining.summary', { metal: t(`stock.metals.${metal}`), in: grams(inFine), out: grams(fine[metal] ?? 0), loss: grams(r3(inFine - (fine[metal] ?? 0))) })}
        </p>
        {separation && (
          <p className="tabular-nums">
            {t('stock.metals.silver')} — {grams(fine.silver ?? 0)} g ({t('refining.silverUnknown')})
          </p>
        )}
      </div>
      <Field id="job_done_remarks" label={t('refining.remarks')}>
        <Textarea id="job_done_remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      </Field>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end">
        <Button type="button" onClick={submit} disabled={complete.isPending}>
          <CheckCircle2 /> {t('refining.complete')}
        </Button>
      </div>
    </section>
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

function Pieces({ title, rows }) {
  const { t } = useTranslation();
  return (
    <section aria-label={title} className="space-y-3 rounded-xl border bg-card p-5 shadow-xs">
      <h2 className="font-semibold">{title}</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-2 pr-2 font-medium">{t('refining.code')}</th>
              <th className="py-2 pr-2 font-medium">{t('refining.metalType')}</th>
              <th className="py-2 pr-2 text-right font-medium">{t('refining.net')}</th>
              <th className="py-2 pr-2 text-right font-medium">{t('refining.purity')}</th>
              <th className="py-2 pr-2 text-right font-medium">{t('refining.fine')}</th>
              <th className="py-2 text-right font-medium">{t('refining.cost')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((p) => (
              <tr key={p.id}>
                <td className="py-1.5 pr-2">
                  <Link className="font-medium hover:underline" to={`/bullion/inventory/${p.id}`}>
                    {p.stock_code}
                  </Link>
                </td>
                <td className="py-1.5 pr-2">{`${t(`stock.metals.${p.metal}`)} · ${t(`stock.types.${p.item_type}`)}`}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{g(p.weight_g ?? p.net_weight_g)}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{p.purity_pct ?? '—'}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{g(p.fine_weight_g)}</td>
                <td className="py-1.5 text-right tabular-nums">{p.cost_amount == null ? '—' : grams(p.cost_amount, 2)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t font-medium">
              <td className="py-2 pr-2" colSpan={2}>
                {rows.length}
              </td>
              <td className="py-2 pr-2 text-right tabular-nums">{grams(rows.reduce((s, p) => s + Number(p.weight_g ?? p.net_weight_g ?? 0), 0))}</td>
              <td />
              <td className="py-2 pr-2 text-right tabular-nums">{grams(rows.reduce((s, p) => s + Number(p.fine_weight_g ?? 0), 0))}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

export default function RefiningJob() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState(null);
  const q = useQuery({ queryKey: ['processes', 'one', id], queryFn: async () => (await api(`/bullion/processes/${id}`)).data });
  const unlink = useMutation({
    meta: { silent: true },
    mutationFn: () => api(`/bullion/processes/${id}/fee-invoice`, { method: 'PATCH', body: { service_invoice_id: null } }),
    onSuccess: () => {
      toast.success(t('refining.linked'));
      qc.invalidateQueries({ queryKey: ['processes'] });
    },
    onError: (e) => toast.error(e.message),
  });
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <p className="text-sm text-destructive">{q.error.message}</p>;
  const job = q.data;
  const metal = job.inputs?.[0]?.metal ?? 'gold';
  const open = job.status === 'open';
  const manage = canManage(user);
  return (
    <div className="space-y-6">
      <Link to="/bullion/refining" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {t('refining.back')}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{job.process_no}</h1>
          <JobStatus status={job.status} />
        </div>
        {open && manage && (
          <Button variant="outline" onClick={() => setDialog('cancel')}>
            <XCircle /> {t('refining.cancel')}
          </Button>
        )}
      </div>
      <section className="rounded-xl border bg-card p-5 shadow-xs">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Item label={t('refining.type')}>{t(`refining.types.${job.process_type}`)}</Item>
          <Item label={t('refining.office')}>{`${job.location.name} (${job.location.code})`}</Item>
          <Item label={t('refining.refinery')}>
            {job.refinery ? (
              <Link className="hover:underline" to={`/bullion/parties/${job.refinery.id}`}>
                {job.refinery.name}
              </Link>
            ) : (
              t('refining.inHouse')
            )}
          </Item>
          <Item label={t('refining.startedAt')}>{longDate(job.started_at)}</Item>
          <Item label={t('refining.completedAt')}>{job.completed_at && longDate(job.completed_at)}</Item>
          <Item label={t('refining.remarks')}>{job.remarks}</Item>
          <div className="col-span-2 space-y-0.5">
            <dt className="text-xs text-muted-foreground">{t('refining.feeInvoice')}</dt>
            <dd className="flex flex-wrap items-center gap-2 font-medium">
              {job.fee_invoice ? (
                <Link className="hover:underline" to={`/bullion/invoices/${job.fee_invoice.id}`}>
                  {job.fee_invoice.invoice_no} · {money(job.fee_invoice.total_amount, job.fee_invoice.currency_code)}
                </Link>
              ) : (
                <span className="text-muted-foreground">{t('refining.noFee')}</span>
              )}
              {canLink(user) && job.status !== 'cancelled' && (
                <>
                  <Button size="xs" variant="outline" onClick={() => setDialog('fee')}>
                    {job.fee_invoice ? t('refining.changeFee') : t('refining.linkFee')}
                  </Button>
                  {job.fee_invoice && (
                    <Button size="xs" variant="ghost" onClick={() => unlink.mutate()} disabled={unlink.isPending}>
                      {t('refining.unlinkFee')}
                    </Button>
                  )}
                </>
              )}
            </dd>
          </div>
        </dl>
      </section>
      <Pieces title={t('refining.goingIn')} rows={job.inputs ?? []} />
      {job.status === 'completed' && (
        <>
          <Pieces title={t('refining.comingOut')} rows={job.outputs ?? []} />
          <div className="space-y-1 rounded-lg bg-muted/50 px-4 py-3 text-sm tabular-nums">
            <p>
              {t('refining.summary', { metal: t(`stock.metals.${metal}`), in: g(job.input_fine_weight_g), out: g(job.output_fine_weight_g), loss: g(job.loss_fine_weight_g) })}
              {job.loss_pct != null && ` · ${t('refining.lossPct', { pct: job.loss_pct })}`}
            </p>
            {job.silver_output_fine_g != null && (
              <p>
                {job.silver_input_fine_g != null
                  ? t('refining.summary', { metal: t('stock.metals.silver'), in: g(job.silver_input_fine_g), out: g(job.silver_output_fine_g), loss: g(job.silver_loss_fine_g) })
                  : `${t('stock.metals.silver')} — ${g(job.silver_output_fine_g)} g (${t('refining.silverUnknown')})`}
              </p>
            )}
          </div>
        </>
      )}
      {open && manage && <Outputs job={job} metal={metal} />}
      {dialog === 'cancel' && <CancelDialog job={job} onClose={() => setDialog(null)} />}
      {dialog === 'fee' && <FeeDialog job={job} onClose={() => setDialog(null)} />}
    </div>
  );
}
