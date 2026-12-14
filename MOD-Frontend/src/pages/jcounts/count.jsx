import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Ban, Printer, ScanLine, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Field, FormDialog } from '../setup/common';
import { Photo } from '../jstock/parts';
import { CountStatus } from './parts';
import { GRAMS, INT, clean, groupLines, lineDiff, progress, signedGrams, ticked, unweighedLots } from './rules';

// One jewellery stock count (Stitch "MOD Gold — Count stock list", tablet first): progress, a scan
// box (scanner or typed tag + Enter), All / Unticked / Ticked, tagged pieces grouped by category
// with a tick and an optional weighed g, weight lots with counted pieces and grams and the
// difference. Submit sends it to the Inventory Manager (unticked pieces become missing); Cancel
// frees the stock. Once submitted the page is read-only and shows every difference.

function Diff({ value }) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  return <span className={cn('tabular-nums', value < 0 && 'text-destructive', value > 0 && 'text-emerald-600 dark:text-emerald-400')}>{signedGrams(value)}</span>;
}

function WeighBox({ line, disabled, onSave }) {
  const { t } = useTranslation();
  const recorded = line.counted_weight_g != null && Number(line.counted_weight_g) !== Number(line.expected_weight_g) ? String(Number(line.counted_weight_g)) : '';
  const [v, setV] = useState(recorded);
  const save = () => {
    const x = clean(v);
    if (x === recorded) return;
    if (x && !GRAMS.test(x)) return toast.error(t('jstock.err.badGrams'));
    onSave(x || String(line.expected_weight_g));
  };
  return <Input aria-label={t('jcount.weighed', { tag: line.jewellery_stock.tag_no })} placeholder={t('jcount.weigh')} inputMode="decimal" className="h-8 w-24 text-right tabular-nums" disabled={disabled} value={v} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), save())} />;
}

function LotRow({ line, editable, onSave }) {
  const { t } = useTranslation();
  const s = line.jewellery_stock;
  const [qty, setQty] = useState(line.counted_quantity != null ? String(line.counted_quantity) : '');
  const [g, setG] = useState(line.counted_weight_g != null ? String(Number(line.counted_weight_g)) : '');
  const save = () => {
    const q = clean(qty);
    const w = clean(g);
    if (q && !INT.test(q)) return toast.error(t('jstock.err.badQuantity'));
    if (w && !GRAMS.test(w)) return toast.error(t('jstock.err.badGrams'));
    const same = q === (line.counted_quantity != null ? String(line.counted_quantity) : '') && w === (line.counted_weight_g != null ? String(Number(line.counted_weight_g)) : '');
    if (same || (!q && !w)) return;
    onSave({ ...(q && { counted_quantity: Number(q) }), ...(w && { counted_weight_g: w }) });
  };
  const name = `${s.purity_name} ${s.jewellery_category.name}`;
  const typed = clean(g) && GRAMS.test(clean(g)) ? Number(clean(g)) - Number(line.expected_weight_g ?? 0) : lineDiff(line);
  return (
    <tr className="border-b last:border-0">
      <td className="px-3 py-2 font-medium">{name}</td>
      <td className="px-3 py-2 text-right tabular-nums">{line.expected_quantity ?? 0}</td>
      <td className="px-3 py-2 text-right">
        {editable ? <Input aria-label={t('jcount.countedQtyOf', { name })} inputMode="numeric" className="ml-auto h-8 w-20 text-right tabular-nums" value={qty} onChange={(e) => setQty(e.target.value)} onBlur={save} /> : <span className="tabular-nums">{line.counted_quantity ?? '—'}</span>}
      </td>
      <td className="px-3 py-2 text-right tabular-nums">{grams(line.expected_weight_g)}</td>
      <td className="px-3 py-2 text-right">
        {editable ? <Input aria-label={t('jcount.countedGramsOf', { name })} inputMode="decimal" className="ml-auto h-8 w-28 text-right tabular-nums" value={g} onChange={(e) => setG(e.target.value)} onBlur={save} /> : <span className="tabular-nums">{line.counted_weight_g != null ? grams(line.counted_weight_g) : '—'}</span>}
      </td>
      <td className="px-3 py-2 text-right">
        <Diff value={typed} />
      </td>
    </tr>
  );
}

function CancelDialog({ count, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState();
  const cancel = useMutation({
    meta: { silent: true },
    mutationFn: (body) => api(`/jewellery/stock-counts/${count.id}/cancel`, { method: 'POST', body }),
    onSuccess: (res) => {
      qc.setQueryData(['jcounts', 'one', String(count.id)], res.data);
      qc.invalidateQueries({ queryKey: ['jcounts', 'list'] });
      toast.success(t('jcount.cancelled'));
      onClose();
    },
    onError: (e) => toast.error(e.message),
  });
  const submit = (e) => {
    e.preventDefault();
    if (!reason.trim()) return setError(t('jstock.err.required'));
    cancel.mutate({ reason: reason.trim() });
  };
  return (
    <FormDialog open title={t('jcount.cancelTitle', { no: count.count_no })} description={t('jcount.cancelDesc')} onClose={onClose} onSubmit={submit} saving={cancel.isPending} saveLabel={t('jcount.cancelCount')}>
      <Field id="cc_reason" label={t('stock.reason')} error={error}>
        <Textarea id="cc_reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

export default function StockCount() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { user } = useAuth();
  const qc = useQueryClient();
  const key = ['jcounts', 'one', id];
  const [scan, setScan] = useState('');
  const [scanMsg, setScanMsg] = useState(null); // { ok, text } under the scan box
  const [show, setShow] = useState('all');
  const [cancelling, setCancelling] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const scanRef = useRef(null);
  const q = useQuery({ queryKey: key, queryFn: async () => (await api(`/jewellery/stock-counts/${id}`)).data });
  const manage = can(user, 'jewellery', 'jewellery.stock.manage');
  const put = (res) => (qc.setQueryData(key, res.data.count ?? res.data), qc.invalidateQueries({ queryKey: ['jcounts', 'list'] }));
  const scanM = useMutation({
    meta: { silent: true },
    mutationFn: (tag) => api(`/jewellery/stock-counts/${id}/scan`, { method: 'POST', body: { tag_no: tag } }),
    onSuccess: (res, tag) => (put(res), setScanMsg({ ok: true, text: t('jcount.found', { tag: tag.toUpperCase() }) }), setScan('')),
    onError: (e) => setScanMsg({ ok: false, text: e.message }),
    onSettled: () => scanRef.current?.focus(),
  });
  const lineM = useMutation({
    meta: { silent: true },
    mutationFn: ({ lineId, body }) => api(`/jewellery/stock-counts/${id}/lines/${lineId}`, { method: 'PUT', body }),
    onSuccess: put,
    onError: (e) => toast.error(e.message),
  });
  const submitM = useMutation({
    meta: { silent: true },
    mutationFn: () => api(`/jewellery/stock-counts/${id}/submit`, { method: 'POST' }),
    onSuccess: (res) => (put(res), setConfirming(false), toast.success(res.data.pending ? t('jcount.submittedWaiting') : t('jcount.applied'))),
    onError: (e) => (setConfirming(false), toast.error(e.message)),
  });
  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <p className="text-sm text-destructive">{q.error.message}</p>;
  const c = q.data;
  const editable = manage && c.status === 'open';
  const busy = lineM.isPending || scanM.isPending;
  const { groups, lots } = groupLines(c.lines);
  const p = progress(c.lines);
  const missingLots = unweighedLots(c.lines).length;
  const visible = (l) => show === 'all' || (show === 'ticked' ? ticked(l) : !ticked(l));
  const tick = (l, on) => lineM.mutate({ lineId: l.id, body: { counted_quantity: on ? 1 : 0, ...(on && { counted_weight_g: String(l.expected_weight_g) }) } });
  const doScan = (e) => {
    e.preventDefault();
    const tag = scan.trim();
    if (tag) scanM.mutate(tag);
  };
  return (
    <div className="space-y-6">
      <section className="space-y-4 rounded-xl border bg-card p-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <Link to="/jewellery/stock-counts" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
              <ArrowLeft className="size-4" /> {t('jcount.title')}
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('jcount.heading', { no: c.count_no })}</h1>
              <span className="rounded-full border px-2 py-0.5 text-xs">{`${c.location.name} (${c.location.code})`}</span>
              <CountStatus status={c.status} />
            </div>
            {c.approval_request && <p className="text-sm text-muted-foreground">{t('jcount.waitingApproval')}</p>}
            {c.remarks && <p className="text-sm text-muted-foreground">{c.remarks}</p>}
          </div>
          {p.total > 0 && (
            <div className="w-full max-w-xs space-y-1" aria-label={t('jcount.progress')}>
              <div className="flex justify-between text-sm">
                <span className="font-medium">{t('jcount.tickedOf', { done: p.done, total: p.total })}</span>
                <span className="text-muted-foreground">{p.pct}%</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={p.pct} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full bg-primary transition-all" style={{ width: `${p.pct}%` }} />
              </div>
            </div>
          )}
        </div>
        {p.total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            {editable ? (
              <form onSubmit={doScan} className="relative w-full sm:max-w-md">
                <ScanLine className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input ref={scanRef} autoFocus aria-label={t('jcount.scan')} placeholder={t('jcount.scan')} className="pl-9" value={scan} onChange={(e) => setScan(e.target.value)} disabled={scanM.isPending} />
                <p role="status" aria-live="polite" className={cn('mt-1 min-h-5 text-sm', scanMsg?.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive')}>
                  {scanMsg?.text}
                </p>
              </form>
            ) : (
              <span />
            )}
            <div className="inline-flex rounded-lg border p-0.5" role="group" aria-label={t('jcount.show')}>
              {[
                ['all', t('jcount.all')],
                ['unticked', t('jcount.unticked', { count: p.total - p.done })],
                ['ticked', t('jcount.ticked', { count: p.done })],
              ].map(([v, label]) => (
                <Button key={v} size="sm" variant={show === v ? 'secondary' : 'ghost'} aria-pressed={show === v} onClick={() => setShow(v)}>
                  {label}
                </Button>
              ))}
            </div>
          </div>
        )}
      </section>

      {groups.map((g) => {
        const rows = g.lines.filter(visible);
        const done = g.lines.filter(ticked).length;
        if (!rows.length) return null;
        return (
          <section key={g.id} className="overflow-hidden rounded-xl border bg-card shadow-xs" aria-label={g.name}>
            <div className="flex items-center justify-between border-b bg-muted/40 px-5 py-3">
              <h2 className="font-semibold">{g.name}</h2>
              <span className="rounded-full border px-2 py-0.5 text-xs">{t('jcount.groupTicked', { done, total: g.lines.length })}</span>
            </div>
            <ul>
              {rows.map((l) => {
                const s = l.jewellery_stock;
                const on = ticked(l);
                return (
                  <li key={l.id} className="flex items-center gap-4 border-b px-5 py-3 last:border-0">
                    <Checkbox className="size-6" aria-label={t('jcount.tick', { tag: s.tag_no })} checked={on} disabled={!editable || busy} onCheckedChange={(v) => tick(l, v === true)} />
                    <div className="size-12 shrink-0 overflow-hidden rounded-md border">
                      <Photo id={s.photo_id} alt={s.tag_no} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{s.tag_no}</p>
                      <p className="text-xs text-muted-foreground">
                        {s.purity_name}
                        {s.design_no ? ` · ${s.design_no}` : ''}
                      </p>
                    </div>
                    {on && editable && <WeighBox line={l} disabled={busy} onSave={(w) => lineM.mutate({ lineId: l.id, body: { counted_weight_g: w } })} />}
                    <div className="text-right">
                      <p className="font-semibold tabular-nums">{grams(l.expected_weight_g)} g</p>
                      <p className="text-xs text-muted-foreground">{t('jstock.net')}</p>
                      {l.counted_weight_g != null && Number(l.counted_weight_g) !== Number(l.expected_weight_g) && (
                        <p className="text-xs">
                          <Diff value={lineDiff(l)} />
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      {lots.length > 0 && (
        <section className="overflow-hidden rounded-xl border bg-card shadow-xs" aria-label={t('jcount.lots')}>
          <div className="border-b px-5 py-3">
            <h2 className="font-semibold">{t('jcount.lots')}</h2>
            <p className="text-xs text-muted-foreground">{t('jcount.lotsHint')}</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b text-xs text-muted-foreground">
                  <th className="px-3 py-2 text-left">{t('jcount.lot')}</th>
                  <th className="px-3 py-2 text-right">{t('jcount.expectedQty')}</th>
                  <th className="px-3 py-2 text-right">{t('jcount.countedQty')}</th>
                  <th className="px-3 py-2 text-right">{t('jcount.expectedGrams')}</th>
                  <th className="px-3 py-2 text-right">{t('jcount.countedGrams')}</th>
                  <th className="px-3 py-2 text-right">{t('jcount.difference')}</th>
                </tr>
              </thead>
              <tbody>
                {lots.map((l) => (
                  <LotRow key={l.id} line={l} editable={editable && !busy} onSave={(body) => lineM.mutate({ lineId: l.id, body })} />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {c.status !== 'open' && (
        <section className="grid gap-4 rounded-xl border bg-card p-5 shadow-xs sm:grid-cols-4" aria-label={t('jcount.result')}>
          {[
            [t('jcount.expected'), c.totals.expected_pieces],
            [t('jcount.counted'), c.totals.counted_pieces],
            [t('jcount.missing'), c.totals.missing],
            [t('jcount.weightDiff'), signedGrams(c.totals.weight_difference_g)],
          ].map(([label, v]) => (
            <div key={label}>
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="text-xl font-semibold tabular-nums">{v}</p>
            </div>
          ))}
        </section>
      )}

      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 border-t bg-background/95 backdrop-blur sm:-mx-6 sm:-mb-6">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <p className="text-sm text-muted-foreground">
            {t('jcount.footer', { done: p.done, total: p.total, left: p.total - p.done })}
            {missingLots > 0 && editable && ` · ${t('jcount.lotsLeft', { count: missingLots })}`}
          </p>
          <div className="flex flex-wrap gap-2">
            {editable && (
              <Button variant="outline" onClick={() => setCancelling(true)}>
                <Ban /> {t('jcount.cancelCount')}
              </Button>
            )}
            <Button variant="outline" asChild>
              <Link to={`/print/jewellery/stock-count/${c.id}`} target="_blank">
                <Printer /> {t('jcount.printList')}
              </Link>
            </Button>
            {editable && (
              <Button disabled={busy || submitM.isPending || missingLots > 0} title={missingLots > 0 ? t('jcount.lotsLeft', { count: missingLots }) : undefined} onClick={() => setConfirming(true)}>
                <Send /> {t('jcount.submit')}
              </Button>
            )}
          </div>
        </div>
      </div>
      {confirming && (
        <FormDialog
          open
          title={t('jcount.submitTitle')}
          description={p.total - p.done > 0 ? t('jcount.submitMissing', { count: p.total - p.done }) : t('jcount.submitAll')}
          onClose={() => setConfirming(false)}
          onSubmit={(e) => (e.preventDefault(), submitM.mutate())}
          saving={submitM.isPending}
          saveLabel={t('jcount.submit')}
        >
          <p className="text-sm text-muted-foreground">{t('jcount.submitNote')}</p>
        </FormDialog>
      )}
      {cancelling && <CancelDialog count={c} onClose={() => setCancelling(false)} />}
    </div>
  );
}

