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
import { grams, longDate, money, pptText } from '@/lib/format';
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

function Lab({ label, children, className }) {
  return (
    <div className={cn('space-y-1', className)}>
      <span className="block text-[11px] font-medium text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

// Coming out, open job: one compact block per bar so it fits the half-width column.
function OutputRows({ rows, setRows: put, metal, separation }) {
  const setRows = (fn) => put(fn(rows));
  const { t } = useTranslation();
  const metals = separation ? ['gold', 'silver'] : [metal];
  const set = (i, k) => (v) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: typeof v === 'string' ? v : clean(v.target.value) } : r)));
  return (
    <section aria-label={t('refining.comingOut')} className="overflow-hidden rounded-lg border bg-card shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b p-4">
        <h2 className="text-base font-semibold">{t('refining.comingOut')}</h2>
        <Button type="button" size="sm" variant="outline" onClick={() => setRows((rs) => [...rs, blankRow(metal)])}>
          <Plus /> {t('refining.addBar')}
        </Button>
      </div>
      <ol className="divide-y">
        {rows.map((r, i) => (
          <li key={i} className="space-y-3 p-4">
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium tabular-nums text-muted-foreground">#{i + 1}</span>
              <div className="w-32">
                {separation ? (
                  <Small label={`${t('refining.metal')} ${i + 1}`} value={r.metal} onChange={set(i, 'metal')} options={metals.map((m) => [m, t(`stock.metals.${m}`)])} />
                ) : (
                  <span className="text-sm font-medium">{t(`stock.metals.${r.metal}`)}</span>
                )}
              </div>
              <div className="w-28">
                <Small label={`${t('refining.itemType')} ${i + 1}`} value={r.item_type} onChange={set(i, 'item_type')} options={['bar', 'scrap'].map((x) => [x, t(`stock.types.${x}`)])} />
              </div>
              <Button type="button" variant="ghost" size="icon-sm" className="ml-auto" aria-label={t('refining.removeRow', { n: i + 1 })} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                <Trash2 />
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Lab label={t('refining.gross')}>
                <Input className="h-8" inputMode="decimal" aria-label={`${t('refining.gross')} ${i + 1}`} value={r.gross} onChange={set(i, 'gross')} />
              </Lab>
              <Lab label={t('refining.net')}>
                <Input className="h-8" inputMode="decimal" placeholder={t('refining.netHint')} aria-label={`${t('refining.net')} ${i + 1}`} value={r.net} onChange={set(i, 'net')} />
              </Lab>
              <Lab label={t('refining.purityPpt')}>
                <Input className="h-8" inputMode="decimal" aria-label={`${t('refining.purityPpt')} ${i + 1}`} value={r.purity} onChange={set(i, 'purity')} />
              </Lab>
              <Lab label={t('refining.fine')}>
                <p className="pt-1.5 text-sm font-medium tabular-nums">{rowFine(r) == null ? '—' : grams(rowFine(r))}</p>
              </Lab>
              <Lab label={t('refining.serial')} className="col-span-2">
                <Input className="h-8" aria-label={`${t('refining.serial')} ${i + 1}`} value={r.serial} onChange={(e) => set(i, 'serial')(e.target.value)} />
              </Lab>
              <Lab label={t('refining.refiner')} className="col-span-2">
                <Input className="h-8" aria-label={`${t('refining.refiner')} ${i + 1}`} value={r.refiner} onChange={(e) => set(i, 'refiner')(e.target.value)} />
              </Lab>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Item({ label, children, className }) {
  return (
    <div className={cn('space-y-1', className)}>
      <dt className="text-[11px] font-medium text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium tabular-nums">{children ?? '—'}</dd>
    </div>
  );
}

function Pieces({ title, rows }) {
  const { t } = useTranslation();
  const sum = (k) => rows.reduce((s, p) => s + Number(p[k] ?? 0), 0);
  return (
    <section aria-label={title} className="overflow-hidden rounded-lg border bg-card shadow-sm">
      <div className="border-b p-4">
        <h2 className="text-base font-semibold">{title}</h2>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 font-medium">{t('refining.code')}</th>
              <th className="px-4 py-2.5 font-medium">{t('refining.metalType')}</th>
              <th className="px-4 py-2.5 text-right font-medium">{t('refining.net')}</th>
              <th className="px-4 py-2.5 text-right font-medium">{t('refining.purityPpt')}</th>
              <th className="px-4 py-2.5 text-right font-medium">{t('refining.fine')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((p) => (
              <tr key={p.id} className="hover:bg-muted/40">
                <td className="px-4 py-2.5">
                  <Link className="font-medium hover:underline" to={`/bullion/inventory/${p.id}`}>
                    {p.stock_code}
                  </Link>
                </td>
                <td className="px-4 py-2.5">{`${t(`stock.metals.${p.metal}`)} · ${t(`stock.types.${p.item_type}`)}`}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{g(p.weight_g ?? p.net_weight_g)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-muted-foreground">{pptText(p.purity_pct)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">{g(p.fine_weight_g)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t bg-muted/50 font-medium">
              <td className="px-4 py-2.5" colSpan={2}>
                {t('refining.totalItems', { count: rows.length })}
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums">{grams(rows.reduce((s, p) => s + Number(p.weight_g ?? p.net_weight_g ?? 0), 0))}</td>
              <td />
              <td className="px-4 py-2.5 text-right tabular-nums">{grams(sum('fine_weight_g'))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

// One metal in the bottom bar: In | Out | Loss (loss red).
function Tally({ metal, inG, outG, lossG, note }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm tabular-nums">
      <span className="text-xs font-medium text-muted-foreground">{t(`stock.metals.${metal}`)}</span>
      <span className="text-muted-foreground">
        {t('refining.in')}: <strong className="text-foreground">{inG == null ? '—' : `${grams(inG)} g`}</strong>
      </span>
      <span className="text-border">|</span>
      <span className="text-muted-foreground">
        {t('refining.out')}: <strong className="text-foreground">{outG == null ? '—' : `${grams(outG)} g`}</strong>
      </span>
      <span className="text-border">|</span>
      <span className="text-muted-foreground">
        {t('refining.loss')}: <strong className="text-destructive">{lossG == null ? '—' : `${grams(lossG)} g`}</strong>
      </span>
      {note && <span className="text-xs text-muted-foreground">({note})</span>}
    </div>
  );
}

export default function RefiningJob() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState(null);
  const [rows, setRows] = useState(null);
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState();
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
  const complete = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api(`/bullion/processes/${id}/complete`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success(t('refining.completed'));
      qc.invalidateQueries({ queryKey: ['processes'] });
      qc.invalidateQueries({ queryKey: ['stock'] });
    },
    onError: (e) => toast.error(e.message),
  });
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <p className="text-sm text-destructive">{q.error.message}</p>;
  const job = q.data;
  const metal = job.inputs?.[0]?.metal ?? 'gold';
  const open = job.status === 'open';
  const manage = canManage(user);
  const editing = open && manage;
  const separation = job.process_type === 'silver_separation';
  const list = rows ?? [blankRow(metal)];
  const fine = outFine(list);
  const inFine = Number(job.input_fine_weight_g ?? 0);
  const submit = () => {
    if (!list.length) return setError(t('refining.noOutputs'));
    const bad = list.findIndex((r) => !rowOk(r));
    if (bad >= 0) return setError(t('refining.badRow', { n: bad + 1 }));
    if ((fine[metal] ?? 0) > inFine) return setError(t('refining.outAboveIn'));
    setError();
    complete.mutate({ outputs: list.map(toOutput), remarks: remarks.trim() || null });
  };
  const done = job.status === 'completed';
  return (
    <div className="space-y-6 pb-4">
      <div className="space-y-4">
        <Link to="/bullion/refining" className="inline-flex w-fit items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" /> {t('refining.title')}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-[-0.01em]">{t('refining.jobTitle', { no: job.process_no })}</h1>
            <JobStatus status={job.status} />
          </div>
          {editing && (
            <Button variant="outline" onClick={() => setDialog('cancel')}>
              <XCircle /> {t('refining.cancel')}
            </Button>
          )}
        </div>
        <section className="rounded-lg border bg-card p-5 shadow-sm">
          <dl className="grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-6">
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
            {job.completed_at && <Item label={t('refining.completedAt')}>{longDate(job.completed_at)}</Item>}
            {job.remarks && <Item label={t('refining.remarks')}>{job.remarks}</Item>}
            <div className="col-span-2 space-y-1">
              <dt className="text-[11px] font-medium text-muted-foreground">{t('refining.feeInvoice')}</dt>
              <dd className="flex flex-wrap items-center gap-2 text-sm font-medium">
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
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Pieces title={t('refining.goingIn')} rows={job.inputs ?? []} />
        {done && <Pieces title={t('refining.comingOut')} rows={job.outputs ?? []} />}
        {editing && (
          <div className="space-y-4">
            <OutputRows rows={list} setRows={setRows} metal={metal} separation={separation} />
            <Field id="job_done_remarks" label={t('refining.remarks')}>
              <Textarea id="job_done_remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
            </Field>
          </div>
        )}
      </div>
      {(editing || done) && (
        <div className="sticky bottom-0 z-20 -mx-4 -mb-4 border-t bg-card px-4 py-3 sm:-mx-6 sm:-mb-6 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div role="status" aria-label={t('refining.comingOut')} className="flex flex-wrap items-center gap-x-6 gap-y-2">
              {editing ? (
                <Tally metal={metal} inG={inFine} outG={fine[metal] ?? 0} lossG={r3(inFine - (fine[metal] ?? 0))} />
              ) : (
                <Tally metal={metal} inG={job.input_fine_weight_g} outG={job.output_fine_weight_g} lossG={job.loss_fine_weight_g} note={job.loss_pct != null ? t('refining.lossPct', { pct: job.loss_pct }) : null} />
              )}
              {separation && editing && <Tally metal="silver" outG={fine.silver ?? 0} note={t('refining.silverUnknown')} />}
              {!editing && job.silver_output_fine_g != null && (
                <Tally metal="silver" inG={job.silver_input_fine_g} outG={job.silver_output_fine_g} lossG={job.silver_loss_fine_g} note={job.silver_input_fine_g == null ? t('refining.silverUnknown') : null} />
              )}
            </div>
            {editing && (
              <div className="flex items-center gap-3">
                {error && <p className="text-sm text-destructive">{error}</p>}
                <Button type="button" onClick={submit} disabled={complete.isPending}>
                  <CheckCircle2 /> {t('refining.complete')}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
      {dialog === 'cancel' && <CancelDialog job={job} onClose={() => setDialog(null)} />}
      {dialog === 'fee' && <FeeDialog job={job} onClose={() => setDialog(null)} />}
    </div>
  );
}
