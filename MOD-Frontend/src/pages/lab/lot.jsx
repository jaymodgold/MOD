import { LedgerRef } from '@/components/ledger-ref';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { ArrowLeft, Ban, Check, FileUp, ScanText, Send, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { dateTime, grams } from '@/lib/format';
import { Attachments } from '@/components/attachments';
import { Field, FormDialog } from '../setup/common';
import { purityFromPpt, purityToKarat } from '../reception/calc';
import { LotStatus } from './lots';
import { BarLinks } from './lot-tree';
import { ImportResultsDialog } from './import-dialog';
import { CertificateDialog } from './certificate-dialog';

// A lab lot (B2.5), as in the Gold Settlement Ledger: one row per bar. While open, bars can be
// removed and the lot sent; once sent, each bar's result is typed in its row (lab ref, purity in
// ppt or %, certificate page) and saved row by row. The lab's certificate PDF is attached to the
// lot and chosen once for the rows. The lot completes with its last result.

const NONE = '__none';
const P2 = /^\d+(\.\d{1,2})?$/;
const P3 = /^\d+(\.\d{1,3})?$/;
const k = (pct) => (pct == null ? '—' : `${purityToKarat(Number(pct))} K`);

function ResultRow({ lotId, item, method, certificate, onSaved }) {
  const { t } = useTranslation();
  const [v, setV] = useState({ lab_ref: '', purity_ppt: '', purity_pct: '', certificate_page: '' });
  const [error, setError] = useState(null);
  const set = (f) => (e) => (setV({ ...v, [f]: e.target.value.replace(',', '.') }), setError(null));
  const shown = v.purity_ppt && P2.test(v.purity_ppt) ? purityFromPpt(Number(v.purity_ppt)) : null;
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      api(`/bullion/lab/lots/${lotId}/items/${item.id}/result`, {
        method: 'POST',
        body: {
          test_method: method,
          lab_ref: v.lab_ref.trim() || null,
          purity_ppt: v.purity_ppt || null,
          purity_pct: v.purity_pct || null,
          certificate_attachment_id: certificate ? Number(certificate) : null,
          certificate_page: v.certificate_page || null,
        },
      }),
    onSuccess: (res) => (toast.success(t('lots.resultSaved', { no: res.data.lot.items.find((i) => i.id === item.id)?.report?.report_no })), onSaved(res.data.lot)),
    onError: (e) => setError(e.fields?.[0]?.message ?? e.message),
  });
  const submit = () => {
    if (!v.purity_ppt && !v.purity_pct) return setError(t('lots.needPurity'));
    if (v.purity_ppt && (!P2.test(v.purity_ppt) || Number(v.purity_ppt) > 1000)) return setError(t('lots.badPpt'));
    if (v.purity_pct && (!P3.test(v.purity_pct) || Number(v.purity_pct) > 100)) return setError(t('lots.badPct'));
    if (v.certificate_page && !/^\d+$/.test(v.certificate_page)) return setError(t('lots.badPage'));
    save.mutate();
  };
  const n = t('bars.ref', { n: item.piece?.line_no });
  const input = (f, label, cls = 'w-24') => (
    <Input
      aria-label={`${label} ${item.reception?.reception_no} ${n}`}
      className={`h-8 ${cls}`}
      inputMode={f === 'lab_ref' ? undefined : 'decimal'}
      value={v[f]}
      onChange={set(f)}
      onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), submit())}
    />
  );
  return (
    <>
      <td className="px-2 py-1.5">{input('lab_ref', t('lots.labRef'), 'w-28')}</td>
      <td className="px-2 py-1.5">
        {input('purity_ppt', t('lots.ppt'))}
        {shown != null && <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">= {shown}% · {k(shown)}</p>}
      </td>
      <td className="px-2 py-1.5">{input('purity_pct', t('lots.pct'))}</td>
      <td className="px-2 py-1.5">{input('certificate_page', t('lots.page'), 'w-16')}</td>
      <td className="px-2 py-1.5 text-right">
        <Button size="sm" disabled={save.isPending} onClick={submit} aria-label={`${t('lots.saveResult')} ${item.reception?.reception_no} ${n}`}>
          <Check /> {t('setup.save')}
        </Button>
        {error && <p className="mt-1 max-w-48 text-left text-xs text-destructive">{error}</p>}
      </td>
    </>
  );
}

function CancelLot({ open, onClose, onConfirm, saving }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  return (
    <FormDialog
      open={open}
      title={t('lots.cancelTitle')}
      description={t('lots.cancelText')}
      onClose={onClose}
      saving={saving || !reason.trim()}
      saveLabel={t('lots.cancel')}
      onSubmit={(e) => (e.preventDefault(), reason.trim() && onConfirm(reason.trim()))}
    >
      <Field id="cancel_reason" label={t('reception.reason')}>
        <Textarea id="cancel_reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

export default function LabLot() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const qc = useQueryClient();
  const [method, setMethod] = useState('fire_assay');
  const [certificate, setCertificate] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [importing, setImporting] = useState(false);
  const [reading, setReading] = useState(false);
  const key = ['lab', 'lot', id];
  const q = useQuery({ queryKey: key, queryFn: async () => (await api(`/bullion/lab/lots/${id}`)).data });
  const files = useQuery({ queryKey: ['attachments', 'bullion_lab_lot', Number(id)], queryFn: async () => (await api(`/attachments?table_name=bullion_lab_lot&record_id=${id}`)).data });
  const update = (lot, msg) => {
    qc.setQueryData(key, lot);
    qc.invalidateQueries({ queryKey: ['lab', 'queue'] });
    qc.invalidateQueries({ queryKey: ['lab', 'lots'] });
    qc.invalidateQueries({ queryKey: ['receptions'] });
    if (msg) toast.success(msg);
  };
  const send = useMutation({ mutationFn: () => api(`/bullion/lab/lots/${id}/send`, { method: 'POST' }), onSuccess: (res) => update(res.data, t('lots.sentMsg')) });
  const cancel = useMutation({
    mutationFn: (reason) => api(`/bullion/lab/lots/${id}/cancel`, { method: 'POST', body: { reason } }),
    onSuccess: (res) => (update(res.data, t('lots.cancelled')), setCancelling(false)),
  });
  const remove = useMutation({ mutationFn: (itemId) => api(`/bullion/lab/lots/${id}/items/${itemId}`, { method: 'DELETE' }), onSuccess: (res) => update(res.data, t('lots.removed')) });

  const back = (
    <Link to="/bullion/lab?tab=lots" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
      <ArrowLeft className="size-4" /> {t('lots.title')}
    </Link>
  );
  if (q.isPending) return <Skeleton className="h-60" />;
  if (q.isError) return <div className="space-y-4">{back}<p className="text-muted-foreground">{t('lots.notFound')}</p></div>;
  const lot = q.data;
  const manage = can(user, 'bullion', 'bullion.reception.manage');
  const open = manage && lot.status === 'open';
  const entering = manage && lot.status === 'sent';
  const done = lot.items.filter((i) => i.report).length;
  const details = [
    ['lots.lab', lot.lab.name],
    ['reception.office', lot.location.name],
    ['reception.metal', t(`metal.${lot.metal}`)],
    ['lots.createdAt', dateTime(lot.created_at)],
    ['lots.sentAt', lot.sent_at ? dateTime(lot.sent_at) : null],
    ['lots.results', `${done} / ${lot.items.length}`],
    ['reception.remarks', lot.remarks],
    ...(lot.status === 'cancelled' ? [['reception.reason', lot.cancel_reason]] : []),
  ];

  return (
    <div className="space-y-6">
      {back}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-[-0.01em]">{lot.lot_no}</h1>
          <LedgerRef value={lot.ledger_ref} />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <LotStatus status={lot.status} />
            <Badge variant="secondary">{t(`lots.types.${lot.lot_type}`)}</Badge>
          </div>
        </div>
        {manage && ['open', 'sent'].includes(lot.status) && (
          <div className="flex flex-wrap gap-2">
            {open && (
              <Button disabled={send.isPending} onClick={() => send.mutate()}>
                <Send /> {t('lots.send')}
              </Button>
            )}
            <Button variant="outline" className="text-destructive" onClick={() => setCancelling(true)}>
              <Ban /> {t('lots.cancel')}
            </Button>
          </div>
        )}
      </div>

      <dl className="grid gap-x-8 gap-y-4 rounded-lg border bg-card p-5 sm:grid-cols-2 lg:grid-cols-4">
        {details.map(([key, v]) => (
          <div key={key}>
            <dt className="text-sm text-muted-foreground">{t(key)}</dt>
            <dd className="font-medium">{v || '—'}</dd>
          </div>
        ))}
      </dl>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">{t('bars.title')}</h2>
        {entering && (
          <div className="flex flex-col gap-3 rounded-lg border bg-muted/30 p-4 sm:flex-row sm:items-end">
            <Field id="test_method" label={t('reception.testMethod')}>
              <Select value={method} onValueChange={(v) => v && setMethod(v)}>
                <SelectTrigger id="test_method" className="w-full sm:w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  {['fire_assay', 'xrf'].map((m) => (
                    <SelectItem key={m} value={m}>
                      {t(`reception.method.${m}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="certificate" label={t('lots.certificate')} hint={files.data?.length ? undefined : t('lots.attachFirst')}>
              <Select value={certificate || NONE} onValueChange={(v) => v && setCertificate(v === NONE ? '' : v)}>
                <SelectTrigger id="certificate" className="w-full sm:w-64">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value={NONE}>{t('lots.noCertificate')}</SelectItem>
                  {(files.data ?? []).map((f) => (
                    <SelectItem key={f.id} value={String(f.id)}>
                      {f.file_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Button type="button" variant="outline" className="sm:ml-auto" onClick={() => setReading(true)}>
              <ScanText /> {t('certRead.button')}
            </Button>
            <Button type="button" variant="outline" onClick={() => setImporting(true)}>
              <FileUp /> {t('lots.import')}
            </Button>
          </div>
        )}
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t('bars.refCol')}</th>
                <th className="px-3 py-2 font-medium">{t('reception.supplier')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('bars.weight')}</th>
                <th className="px-3 py-2 text-right font-medium">{t('bars.agreed')}</th>
                <th className="px-3 py-2 font-medium">{t('lots.labRef')}</th>
                <th className="px-3 py-2 font-medium">{entering ? t('lots.ppt') : t('lots.labPurity')}</th>
                <th className="px-3 py-2 font-medium">{entering ? t('lots.pct') : t('lots.fine')}</th>
                <th className="px-3 py-2 font-medium">{t('lots.page')}</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {lot.items.map((i) => {
                const r = i.report;
                const ref = (
                  <Link className="hover:underline" to={`/bullion/reception/${i.reception?.id}`}>
                    {i.reception?.reception_no} · {t('bars.ref', { n: i.piece?.line_no })}
                  </Link>
                );
                return (
                  <tr key={i.id} className="align-top">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {i.reception ? ref : i.stock?.stock_code}
                      {((i.invoices?.length ?? 0) > 0 || (i.purity_reports?.length ?? 0) > 0) && (
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          <BarLinks item={i} />
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2.5">{i.reception?.party.name ?? '—'}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{grams(i.piece?.declared_gross_weight_g ?? i.stock?.gross_weight_g)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{i.piece?.declared_karat == null ? '—' : `${Number(i.piece.declared_karat)} K`}</td>
                    {r ? (
                      <>
                        <td className="px-3 py-2.5">{r.lab_ref ?? '—'}</td>
                        <td className="px-3 py-2.5 tabular-nums">
                          <Link className="hover:underline" to={`/bullion/lab/reports/${r.id}`}>
                            {r.purity_pct == null ? '—' : `${Number(r.purity_pct)}% · ${k(r.purity_pct)}`}
                          </Link>
                        </td>
                        <td className="px-3 py-2.5 tabular-nums">{r.fine_weight_g == null ? '—' : `${grams(r.fine_weight_g)} g`}</td>
                        <td className="px-3 py-2.5 tabular-nums">{r.certificate_page ?? '—'}</td>
                        <td />
                      </>
                    ) : entering ? (
                      <ResultRow lotId={lot.id} item={i} method={method} certificate={certificate} onSaved={(l) => update(l)} />
                    ) : (
                      <>
                        <td colSpan={4} className="px-3 py-2.5 text-muted-foreground">
                          {lot.status === 'open' ? t('lots.notSentYet') : '—'}
                        </td>
                        <td className="px-1 py-1 text-right">
                          {open && lot.items.length > 1 && (
                            <Button variant="ghost" size="icon-sm" aria-label={t('lots.remove', { no: i.reception?.reception_no, n: i.piece?.line_no })} disabled={remove.isPending} onClick={() => remove.mutate(i.id)}>
                              <Trash2 />
                            </Button>
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">{t('lots.files')}</h2>
        <Attachments tableName="bullion_lab_lot" recordId={lot.id} canEdit={manage && lot.status !== 'cancelled'} />
      </div>

      {importing && (
        <ImportResultsDialog
          lot={lot}
          method={method}
          certificate={certificate}
          certificateName={files.data?.find((f) => String(f.id) === certificate)?.file_name}
          onDone={(l) => update(l)}
          onClose={() => setImporting(false)}
        />
      )}
      {reading && <CertificateDialog lot={lot} method={method} onDone={(l) => update(l)} onClose={() => setReading(false)} />}
      <CancelLot open={cancelling} onClose={() => setCancelling(false)} onConfirm={(reason) => cancel.mutate(reason)} saving={cancel.isPending} />
    </div>
  );
}
