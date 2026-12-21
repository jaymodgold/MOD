import { LedgerRef } from '@/components/ledger-ref';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Ban, Banknote, Lock, Pencil, Scale } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tone } from '@/components/tone';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { sumRound } from '@/lib/exact';
import { grams, money, relativeDateTime, shortDate, rateText } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Field, FormDialog } from '../setup/common';
import { karatOf } from './lines';
import { InvoiceStatus, PaymentStatus } from './parts';
import { ReportSent } from '../purity/sent-chip';

// A bullion invoice (B3.2): header, bars in the ledger style, a summary card and — for a
// fixed-price purchase with lab engagement — the settlement card: provisional (agreed carat) vs
// lab per bar, the relicat and "Settle on lab", which switches the bars to their lab values.

const MANAGE = 'bullion.invoice.manage';

function Row({ label, children, strong }) {
  return (
    <div className={cn('flex justify-between gap-3', strong && 'border-t pt-2 text-base font-semibold')}>
      <dt className={strong ? '' : 'text-muted-foreground'}>{label}</dt>
      <dd className="text-right tabular-nums">{children}</dd>
    </div>
  );
}

function Card({ title, aside, children, className }) {
  return (
    <section className={cn('overflow-hidden rounded-lg border bg-card shadow-sm', className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
        <h2 className="text-base font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Settlement({ inv, canSettle }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const q = useQuery({ queryKey: ['invoices', 'settlement', inv.id], queryFn: async () => (await api(`/bullion/invoices/${inv.id}/settlement`)).data });
  const settle = useMutation({
    mutationFn: () => api(`/bullion/invoices/${inv.id}/settle`, { method: 'POST' }),
    onSuccess: (res) => {
      if (res.pending_approval) toast.info(t('invoices.settlePending'));
      else toast.success(t('invoices.settled'));
      qc.invalidateQueries({ queryKey: ['invoices'] });
    },
  });
  const st = q.data;
  if (!st?.applies) return null;
  const c = inv.currency_code;
  const r = Number(st.relicat);
  const tested = st.lines.filter((l) => l.lab).length;
  const provisional = sumRound(...st.lines.map((l) => l.provisional.amount ?? 0));
  return (
    <section className="space-y-3 rounded-lg border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{t('invoices.settlement')}</h2>
        {st.settled ? (
          <Badge variant="outline" className="border-transparent bg-success-soft text-success">{t('invoices.settledBadge')}</Badge>
        ) : (
          <span className="text-sm text-muted-foreground">{t('invoices.labProgress', { done: tested, count: st.lines.length })}</span>
        )}
      </div>
      <dl className="space-y-2 text-sm">
        <Row label={t('invoices.provisional')}>{money(provisional, c)}</Row>
        {tested > 0 && <Row label={t('invoices.labAmount')}>{money(provisional + r, c)}</Row>}
        {tested > 0 && !st.settled && (
          <Row label={t('invoices.relicat')} strong>
            <span className={r > 0 ? 'text-destructive' : r < 0 ? 'text-success' : ''}>{money(Math.abs(r), c)}</span>
            <span className="block text-xs font-normal text-muted-foreground">{r > 0 ? t('invoices.weOwe') : r < 0 ? t('invoices.theyOwe') : t('invoices.even')}</span>
          </Row>
        )}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? t('invoices.hideBars') : t('invoices.showBars')}
        </Button>
        {canSettle && !st.settled && (
          <Button size="sm" disabled={!st.ready || !inv.report_sent_at || settle.isPending} onClick={() => settle.mutate()} title={!inv.report_sent_at ? t('purity.sendFirst') : st.ready ? undefined : t('invoices.labPending')}>
            <Scale /> {t('invoices.settle')}
          </Button>
        )}
      </div>
      {!st.ready && !st.settled && <p className="text-xs text-muted-foreground">{t('invoices.labPending')}</p>}
      {st.ready && !st.settled && !inv.report_sent_at && <p className="text-xs text-muted-foreground">{t('purity.sendFirst')}</p>}
      {open && (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t('bars.refCol')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('invoices.provisional')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('invoices.lab')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('invoices.difference')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {st.lines.map((l) => {
                const line = inv.lines.find((x) => x.id === l.line_id);
                return (
                  <tr key={l.line_id}>
                    <td className="px-3 py-2 whitespace-nowrap">{line?.piece ? `${line.piece.reception_no} · ${t('bars.ref', { n: line.piece.line_no })}` : l.line_no}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {karatOf(l.provisional.purity_pct)} K · {grams(l.provisional.fine_weight_g)} g
                      <span className="block text-xs text-muted-foreground">{money(l.provisional.amount, c)}</span>
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {l.lab ? (
                        <>
                          {karatOf(l.lab.purity_pct)} K · {grams(l.lab.fine_weight_g)} g
                          <span className="block text-xs text-muted-foreground">{money(l.lab.amount, c)}</span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">{t('invoices.waitingLab')}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{l.difference == null ? '—' : money(l.difference, c)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// Payments allocated to this invoice (B4.2), newest first, each linking to its page.
function InvoicePayments({ inv }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['payments', 'list', { invoice_id: inv.id }], queryFn: async () => (await api(`/bullion/payments?invoice_id=${inv.id}&page_size=100`)).data });
  const rows = q.data ?? [];
  return (
    <section className="space-y-3">
      <ul className="divide-y rounded-lg border bg-card text-sm">
        {rows.map((p) => {
          const a = p.allocations?.find((x) => x.invoice.id === inv.id);
          return (
            <li key={p.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
              <Link className="font-medium hover:underline" to={`/bullion/payments/${p.id}`}>{p.payment_no}</Link>
              <span className="text-muted-foreground">{shortDate(p.paid_at)} · {t(`payments.methods.${p.method}`)}</span>
              {p.status !== 'approved' && <span className="text-xs text-muted-foreground">{t(`payments.status.${p.status}`)}</span>}
              <span className="ml-auto tabular-nums">{a?.invoice_amount != null ? money(a.invoice_amount, inv.currency_code) : p.method === 'metal' ? `${grams(a?.weight_g)} g` : money(a?.amount ?? p.amount, p.currency_code)}</span>
            </li>
          );
        })}
        {!rows.length && <li className="px-3 py-4 text-center text-muted-foreground">{q.isPending ? '…' : t('payments.noPayments')}</li>}
      </ul>
    </section>
  );
}

// Price fixings allocated to this unfixed invoice, with the grams each fixed here.
function InvoiceFixings({ inv }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['fixings', 'list', { invoice_id: inv.id }], queryFn: async () => (await api(`/bullion/fixings?invoice_id=${inv.id}&page_size=100`)).data });
  const rows = q.data ?? [];
  return (
    <section className="space-y-3">
      <ul className="divide-y rounded-lg border bg-card text-sm">
        {rows.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-3 px-3 py-2">
            <Link className="font-medium hover:underline" to={`/bullion/fixing/${f.id}`}>{f.fixing_no}</Link>
            <span className="text-muted-foreground">{shortDate(f.fixed_at)} · {rateText(f.rate_per_g, f.currency_code)}/g</span>
            <span className="ml-auto tabular-nums">{grams(f.weight_g)} g</span>
          </li>
        ))}
        {!rows.length && <li className="px-3 py-4 text-center text-muted-foreground">{q.isPending ? '…' : t('fixing.noFixings')}</li>}
      </ul>
    </section>
  );
}

function CancelInvoice({ open, onClose, onConfirm, saving }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  return (
    <FormDialog open={open} title={t('invoices.cancelTitle')} description={t('invoices.cancelText')} onClose={onClose} saving={saving || !reason.trim()} saveLabel={t('invoices.cancel')} onSubmit={(e) => (e.preventDefault(), reason.trim() && onConfirm(reason.trim()))}>
      <Field id="cancel_reason" label={t('reception.reason')}>
        <Textarea id="cancel_reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

export default function InvoiceView() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const [params, setParams] = useSearchParams();
  const q = useQuery({ queryKey: ['invoices', 'one', id], queryFn: async () => (await api(`/bullion/invoices/${id}`)).data });
  const cancel = useMutation({
    mutationFn: (reason) => api(`/bullion/invoices/${id}/cancel`, { method: 'POST', body: { reason } }),
    onSuccess: (res) => {
      toast.success(res.pending_approval ? t('invoices.cancelPending') : t('invoices.cancelled'));
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['receptions'] });
      setCancelling(false);
    },
  });
  const back = (
    <Link to="/bullion/invoices" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
      <ArrowLeft className="size-4" /> {t('nav.invoices')}
    </Link>
  );
  if (q.isPending) return <Skeleton className="h-60" />;
  if (q.isError) return <div className="space-y-4">{back}<p className="text-muted-foreground">{t('invoices.notFound')}</p></div>;
  const inv = q.data;
  const c = inv.currency_code;
  const manage = can(user, 'bullion', MANAGE) && inv.status !== 'cancelled' && !inv.approval_request;
  const fixed = inv.pricing_type === 'fixed';
  const bars = inv.lines.filter((l) => l.line_type !== 'service');
  const fees = inv.lines.filter((l) => l.line_type === 'service');
  const remaining = inv.total_amount == null ? null : Number(inv.total_amount) - Number(inv.paid_amount ?? 0);
  // "Add payment": purchase → we pay out, sale → we receive; an overpaid invoice flips to a refund.
  const paying = inv.invoice_type === 'purchase' ? 'out' : 'in';
  const refund = remaining != null && remaining < 0;
  const payHref =
    can(user, 'bullion', 'bullion.payment.manage') && inv.status !== 'cancelled' && (remaining == null || remaining !== 0)
      ? `/bullion/payments/new?${new URLSearchParams({ party: inv.party.id, direction: refund ? (paying === 'out' ? 'in' : 'out') : paying, invoice: inv.id, office: inv.location.id, ...(remaining != null ? { amount: String(Math.abs(remaining).toFixed(2)) } : {}) })}`
      : null;
  // "Fix price": an open unfixed invoice; its unfixed grams, party, metal, side and office filled.
  const unfixedG = Math.max(0, Number(inv.total_fine_weight_g ?? 0) - Number(inv.fixed_weight_g ?? 0) - Number(inv.metal_settled_weight_g ?? 0));
  const fixHref =
    !fixed && inv.metal && can(user, 'bullion', 'bullion.fixing.manage') && inv.status !== 'cancelled' && unfixedG > 0
      ? `/bullion/fixing/new?${new URLSearchParams({ party: inv.party.id, side: inv.invoice_type === 'sale' ? 'sell' : 'buy', metal: inv.metal, invoice: inv.id, office: inv.location.id, grams: String(Number(unfixedG.toFixed(3))) })}`
      : null;
  const details = [
    [inv.invoice_type === 'sale' ? 'invoices.customer' : 'invoices.supplier', <Link key="p" className="hover:underline" to={`/bullion/parties/${inv.party.id}`}>{inv.party.name}</Link>],
    ['reception.office', inv.location.name],
    ['invoices.date', shortDate(inv.invoice_date)],
    ['invoices.currency', c],
    ['parties.agent', inv.agent?.name ?? t('parties.direct')],
    ['reception.metal', inv.metal ? t(`metal.${inv.metal}`) : null],
    ...(fixed && inv.invoice_type === 'purchase' && inv.metal ? [['invoices.engagement', inv.lab_engagement ? t('invoices.yes') : t('invoices.no')]] : []),
    ['reception.remarks', inv.remarks],
  ];

  const sale = inv.invoice_type === 'sale';
  const settledMetal = Number(inv.metal_settled_weight_g ?? 0);
  const tab = params.get('tab') === 'payments' || fixed ? 'payments' : 'fixings';
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" asChild>
            <Link to="/bullion/invoices">
              <ArrowLeft /> {t('nav.invoices')}
            </Link>
          </Button>
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">{inv.invoice_no}</h1>
          <Tone tone={sale ? 'violet' : 'blue'}>{t(`invoices.type.${inv.invoice_type}`)}</Tone>
          <Tone tone={fixed ? 'blue' : 'amber'}>{t(`invoices.pricingType.${inv.pricing_type}`)}</Tone>
          <InvoiceStatus status={inv.status} />
          <PaymentStatus status={inv.payment_status} />
          {inv.metal && <Tone>{t(`metal.${inv.metal}`)}</Tone>}
          {inv.invoice_type === 'purchase' && inv.metal && inv.status !== 'cancelled' && (
            <ReportSent sentAt={inv.report_sent_at} path={`/bullion/invoices/${inv.id}/report-sent`} canEdit={can(user, 'bullion', MANAGE)} onDone={(d) => (qc.setQueryData(['invoices', 'one', String(inv.id)], d), qc.invalidateQueries({ queryKey: ['invoices'] }))} />
          )}
          {inv.approval_request && <Badge variant="outline" className="border-transparent bg-warning-soft text-warning">{t('invoices.waitingApproval')}</Badge>}
        </div>
        <LedgerRef value={inv.ledger_ref} />
        <div className="flex flex-wrap gap-2">
          {fixHref && (
            <Button variant="outline" asChild>
              <Link to={fixHref}><Lock /> {t('fixing.fixPrice')}</Link>
            </Button>
          )}
          {payHref && (
            <Button variant="outline" asChild>
              <Link to={payHref}><Banknote /> {t('payments.addPayment')}</Link>
            </Button>
          )}
          {manage && inv.metal && (
            <>
              <Button onClick={() => navigate('edit')}><Pencil /> {t('invoices.editShort')}</Button>
              <Button variant="outline" className="border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={() => setCancelling(true)}><Ban /> {t('invoices.cancel')}</Button>
            </>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
        <div className="space-y-6">
          <Card title={t('invoices.details')} aside={inv.updated_at && <span className="text-xs text-muted-foreground">{t('invoices.lastUpdated', { at: relativeDateTime(inv.updated_at) })}</span>}>
            <dl className="grid gap-x-6 gap-y-4 border-t p-5 sm:grid-cols-2 lg:grid-cols-3">
              {details.map(([k, v]) => (
                <div key={k}>
                  <dt className="text-sm text-muted-foreground">{t(k)}</dt>
                  <dd className="font-medium">{v || '—'}</dd>
                </div>
              ))}
            </dl>
          </Card>

          <Card title={sale ? t('invoices.stockTitle') : t('invoices.lines')} aside={<span className="text-xs text-muted-foreground">{t('invoices.linesSummary', { count: bars.length, fine: grams(inv.total_fine_weight_g) })}</span>}>
            <div className="overflow-x-auto border-t">
              <table className="w-full text-sm">
                <thead className="bg-muted text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">#</th>
                    <th className="px-4 py-2.5 font-medium">{t('bars.refCol')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('invoices.source')}</th>
                    <th className="px-4 py-2.5 text-right font-medium">{t('bars.weight')}</th>
                    <th className="px-4 py-2.5 text-right font-medium">{t('bars.karat')}</th>
                    <th className="px-4 py-2.5 text-right font-medium">{t('bars.pure')}</th>
                    {fixed && <th className="px-4 py-2.5 text-right font-medium">{t('invoices.base')}</th>}
                    {fixed && <th className="px-4 py-2.5 text-right font-medium">{t('invoices.amount')}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {bars.map((l, i) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5 text-muted-foreground">{i + 1}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{l.piece ? `${l.piece.reception_no} · ${t('bars.ref', { n: l.piece.line_no })}` : l.stock?.stock_code ?? l.description}</td>
                      <td className="px-4 py-2.5">{l.value_source ? t(`invoices.sources.${l.value_source}`) : '—'}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">{grams(l.net_weight_g ?? l.gross_weight_g)}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">{l.purity_pct == null ? '—' : `${karatOf(l.purity_pct)} K`}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap font-medium tabular-nums">{grams(l.fine_weight_g)}</td>
                      {fixed && <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">{l.rate_per_g == null ? '—' : rateText(l.rate_per_g, c)}</td>}
                      {fixed && <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">{l.amount == null ? '—' : money(l.amount, c)}</td>}
                    </tr>
                  ))}
                  {fees.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5" colSpan={fixed ? 7 : 5}>
                        <Tone tone="blue">{t('invoices.fee')}</Tone> {l.description}
                      </td>
                      {fixed && <td className="px-4 py-2.5 text-right whitespace-nowrap tabular-nums">{sale ? '+' : '−'}{money(l.amount, c)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Tabs value={tab} onValueChange={(v) => setParams(v === 'fixings' ? {} : { tab: v }, { replace: true })}>
            <TabsList>
              {!fixed && inv.metal && <TabsTrigger value="fixings">{t('invoices.tabFixings')}</TabsTrigger>}
              <TabsTrigger value="payments">{t('invoices.tabPayments')}</TabsTrigger>
            </TabsList>
          </Tabs>
          {tab === 'fixings' && !fixed && inv.metal ? (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                {t('invoices.unfixedBalance')} <span className="font-semibold text-foreground">{grams(unfixedG)} g</span>
              </p>
              <InvoiceFixings inv={inv} />
            </div>
          ) : (
            <InvoicePayments inv={inv} />
          )}
        </div>

        <aside className="space-y-6">
          <Card title={t('invoices.metalSummary')}>
            <dl className="space-y-2 border-t p-5 text-sm">
              <Row label={t('invoices.totalFine')}><span className="font-semibold">{grams(inv.total_fine_weight_g)} g</span></Row>
              {inv.weight_type && <Row label={t('invoices.rateWeight')}>{rateText(inv.rate_typed, c)} / {inv.weight_type.name} ({grams(inv.rate_weight_g)} g)</Row>}
              {!fixed && <Row label={t('invoices.fixedGrams')}>{grams(inv.fixed_weight_g)} g</Row>}
              {!fixed && <Row label={t('invoices.settledInMetal')}>{grams(settledMetal)} g</Row>}
              {!fixed && <Row label={t('invoices.unfixedGrams')} strong>{grams(unfixedG)} g</Row>}
            </dl>
          </Card>
          {!fixed && (
            <Card title={t('invoices.marginTitle')}>
              <dl className="space-y-2 border-t p-5 text-sm">
                {inv.provisional_rate_per_g != null && <Row label={t('invoices.provisionalRate')}>{rateText(inv.provisional_rate_per_g)}</Row>}
                {inv.margin_pct != null && <Row label={t('invoices.margin')}>{Number(inv.margin_pct)}%</Row>}
                {inv.provisional_amount != null && <Row label={t('invoices.provisionalAmount')}>{money(inv.provisional_amount, c)}</Row>}
                {inv.margin_amount != null && <Row label={t('invoices.marginAmount')}>{money(inv.margin_amount, c)}</Row>}
                {inv.swap_amount != null && Number(inv.swap_amount) !== 0 && <Row label={t('invoices.swap')}>{money(inv.swap_amount, c)}</Row>}
                {fees.length > 0 && <Row label={t('invoices.fees')}>{money(fees.reduce((x, l) => x + Number(l.amount ?? 0), 0), c)}</Row>}
                {inv.payment_limit_amount != null && (
                  <p className="flex justify-between gap-3 rounded-lg border bg-info/5 px-3 py-2.5 font-semibold">
                    <span>{t('invoices.paymentLimit')}</span>
                    <span className="tabular-nums">{money(inv.payment_limit_amount, c)}</span>
                  </p>
                )}
              </dl>
            </Card>
          )}
          <Card title={t('invoices.paymentSummary')}>
            <dl className="space-y-2 border-t p-5 text-sm">
              {Number(inv.discount_amount ?? 0) > 0 && <Row label={t('invoices.discount')}>−{money(inv.discount_amount, c)}</Row>}
              {Number(inv.other_charges ?? 0) !== 0 && <Row label={t('invoices.otherCharges')}>{money(inv.other_charges, c)}</Row>}
              <Row label={t('invoices.total')} strong>{inv.total_amount == null ? t('invoices.afterFixing') : money(inv.total_amount, c)}</Row>
              <Row label={t('invoices.paid')}>{money(inv.paid_amount ?? 0, c)}</Row>
              {remaining != null && <Row label={t(sale ? 'invoices.remaining' : 'invoices.canStillPay')}><span className="font-semibold">{money(remaining, c)}</span></Row>}
              {inv.commission_amount != null && <Row label={`${t('invoices.commission')}${inv.agent ? ` (${inv.agent.name})` : ''}`}>{money(inv.commission_amount, c)}</Row>}
            </dl>
          </Card>
          <Settlement inv={inv} canSettle={manage} />
        </aside>
      </div>
      <CancelInvoice open={cancelling} onClose={() => setCancelling(false)} onConfirm={(r) => cancel.mutate(r)} saving={cancel.isPending} />
    </div>
  );
}
