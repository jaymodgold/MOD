import { LedgerRef } from '@/components/ledger-ref';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Ban, FileText, Pencil, Printer } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { grams, longDate, pptText } from '@/lib/format';
import { Field, FormDialog } from '../setup/common';
import { PurityState } from './list';
import { ReportSent } from './sent-chip';

// A purity report (B15): header, totals, bars with buyer weight, lab purity, pure g and ounces
// (provisional columns while bars are incomplete), "Report sent" chip with undo, print and the
// bars' certificate pages.

function CancelDialog({ open, onClose, onConfirm, saving }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  return (
    <FormDialog open={open} title={t('purity.cancelTitle')} description={t('purity.cancelText')} onClose={onClose} saving={saving || !reason.trim()} saveLabel={t('purity.cancel')} onSubmit={(e) => (e.preventDefault(), reason.trim() && onConfirm(reason.trim()))}>
      <Field id="cancel_reason" label={t('reception.reason')}>
        <Textarea id="cancel_reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

export default function PurityView() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [cancelling, setCancelling] = useState(false);
  const key = ['purity', 'one', id];
  const q = useQuery({ queryKey: key, queryFn: async () => (await api(`/bullion/lab/purity-reports/${id}`)).data });
  const update = (r) => (qc.setQueryData(key, r), qc.invalidateQueries({ queryKey: ['purity', 'list'] }));
  const cancel = useMutation({
    mutationFn: (reason) => api(`/bullion/lab/purity-reports/${id}/cancel`, { method: 'POST', body: { reason } }),
    onSuccess: (res) => (update(res.data), setCancelling(false), toast.success(t('purity.cancelled'))),
  });
  const back = (
    <Link to="/bullion/lab?tab=purity" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
      <ArrowLeft className="size-4" /> {t('purity.title')}
    </Link>
  );
  if (q.isPending) return <Skeleton className="h-60" />;
  if (q.isError) return <div className="space-y-4">{back}<p className="text-muted-foreground">{t('purity.notFound')}</p></div>;
  const r = q.data;
  const manage = can(user, 'bullion', 'bullion.reception.manage') && r.status === 'open';
  const editable = manage && !r.report_sent_at;
  const hasCerts = r.items.some((b) => b.lab?.certificate_attachment_id && b.lab?.certificate_page);
  const missingWeights = r.items.filter((b) => !b.buyer_weight_g).length;
  const notReady = missingWeights ? t('purity.missingWeights', { count: missingWeights }) : !r.complete ? t('purity.labPending') : undefined;
  const details = [
    ['invoices.customer', <Link key="p" className="hover:underline" to={`/bullion/parties/${r.party.id}`}>{r.party.name}</Link>],
    ['reception.office', r.location.name],
    ['invoices.date', longDate(r.report_date)],
    ['purity.agreed', r.agreed_purity_pct == null ? null : `${pptText(r.agreed_purity_pct)} ‰`],
    ['reception.remarks', r.remarks],
    ...(r.status === 'cancelled' ? [['reception.reason', r.cancel_reason]] : []),
  ];
  const cards = [
    ['purity.bars', `${r.totals.complete_bars} / ${r.totals.bars}`],
    ['purity.buyerWeight', `${grams(r.totals.buyer_weight_g)} g`],
    [r.complete ? 'bars.pure' : 'purity.provisionalPure', `${grams(r.complete ? r.totals.pure_weight_g : r.totals.provisional_pure_weight_g)} g`],
    ['purity.ounces', r.complete ? r.totals.ounces : '—'],
    ['purity.avgPurity', r.totals.purity_pct == null ? '—' : `${pptText(r.totals.purity_pct)} ‰`],
  ];

  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">{r.report_no}</h1>
          <LedgerRef value={r.ledger_ref} />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {r.status === 'cancelled' ? <PurityState report={r} /> : <ReportSent sentAt={r.report_sent_at} path={`/bullion/lab/purity-reports/${r.id}/sent`} canEdit={manage} disabledReason={notReady} onDone={update} />}
            <Badge variant="secondary">{t(`metal.${r.metal}`)}</Badge>
            {!r.complete && r.status === 'open' && <Badge variant="outline" className="border-transparent bg-info-soft text-info">{t('purity.provisional')}</Badge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to={`/print/bullion/purity-report/${r.id}`} target="_blank">
              <Printer /> {t('purity.print')}
            </Link>
          </Button>
          {hasCerts && (
            <Button variant="outline" asChild>
              <a href={`/api/bullion/lab/purity-reports/${r.id}/certificates`} target="_blank" rel="noreferrer">
                <FileText /> {t('purity.certificates')}
              </a>
            </Button>
          )}
          {editable && (
            <>
              <Button variant="outline" onClick={() => navigate('edit')}>
                <Pencil /> {t('purity.editShort')}
              </Button>
              <Button variant="outline" className="text-destructive" onClick={() => setCancelling(true)}>
                <Ban /> {t('purity.cancel')}
              </Button>
            </>
          )}
        </div>
      </div>
      {manage && r.report_sent_at && <p className="text-sm text-muted-foreground">{t('purity.sentLocked')}</p>}

      <dl className="grid gap-x-8 gap-y-4 rounded-lg border bg-card p-5 sm:grid-cols-2 lg:grid-cols-3">
        {details.map(([k, v]) => (
          <div key={k}>
            <dt className="text-sm text-muted-foreground">{t(k)}</dt>
            <dd className="font-medium">{v || '—'}</dd>
          </div>
        ))}
      </dl>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {cards.map(([k, v]) => (
          <div key={k} className="rounded-lg border bg-card p-4">
            <dt className="text-sm text-muted-foreground">{t(k)}</dt>
            <dd className="text-lg font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('bars.title')}</h2>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t('bars.refCol')}</th>
                <th className="px-3 py-2 font-medium">{t('reception.supplier')}</th>
                <th className="px-3 py-2 font-medium">{t('lots.labRef')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('purity.buyerWeight')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('purity.purity')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('bars.pure')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('purity.ounces')}</th>
                {!r.complete && <th className="px-3 py-2 text-right font-medium">{t('purity.provisionalPure')}</th>}
                <th className="px-3 py-2 font-medium">{t('lots.page')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {r.items.map((b) => (
                <tr key={b.id}>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <Link className="hover:underline" to={`/bullion/reception/${b.reception.id}`}>
                      {b.reception.reception_no} · {t('bars.ref', { n: b.piece.line_no })}
                    </Link>
                  </td>
                  <td className="px-3 py-2">{b.reception.party.name}</td>
                  <td className="px-3 py-2">{b.lab?.lab_ref ?? '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{b.buyer_weight_g ? grams(b.buyer_weight_g) : <span className="text-warning">{t('purity.pending')}</span>}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {b.lab ? (
                      <Link className="hover:underline" to={`/bullion/lab/reports/${b.lab.report_id}`}>
                        {pptText(b.purity_pct)} ‰
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">{t('purity.noLab')}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{b.pure_weight_g ? grams(b.pure_weight_g) : '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{b.ounces ?? '—'}</td>
                  {!r.complete && <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">{b.provisional.pure_weight_g ? grams(b.provisional.pure_weight_g) : '—'}</td>}
                  <td className="px-3 py-2 tabular-nums">{b.lab?.certificate_page ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <CancelDialog open={cancelling} onClose={() => setCancelling(false)} onConfirm={(reason) => cancel.mutate(reason)} saving={cancel.isPending} />
    </div>
  );
}
