import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { Field, FormDialog } from '../setup/common';
import { purityFromPpt } from '../reception/calc';
import { parseResults, toResults } from './import';

// "Import results" on a sent lot (B14): rows pasted from the lab's table, matched to the bars by
// ref (or in lot order). Method and certificate come from the choices above the bars table.
// All or nothing: the import is allowed only when every row is good, and the server saves them in
// one transaction.

export function ImportResultsDialog({ lot, method, certificate, certificateName, onDone, onClose }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [byOrder, setByOrder] = useState(false);
  const [error, setError] = useState(null);
  const rows = parseResults(text, lot.items, { byOrder });
  const good = toResults(rows);
  const bad = rows.length - good.length;
  const save = useMutation({
    meta: { silent: true },
    mutationFn: () =>
      api(`/bullion/lab/lots/${lot.id}/results`, {
        method: 'POST',
        body: { test_method: method, certificate_attachment_id: certificate ? Number(certificate) : null, results: good },
      }),
    onSuccess: (res) => (toast.success(t('lots.imported', { count: good.length })), onDone(res.data.lot), onClose()),
    onError: (e) => setError(e.fields?.[0]?.message ?? e.message),
  });
  const submit = (e) => {
    e.preventDefault();
    if (good.length && !bad) save.mutate();
  };
  const barOf = (i) => (i.reception ? `${i.reception.reception_no} · ${t('bars.ref', { n: i.piece?.line_no })}` : i.stock?.stock_code);
  return (
    <FormDialog
      open
      wide
      title={t('lots.importTitle')}
      description={t(byOrder ? 'lots.importOrderText' : 'lots.importText')}
      onClose={onClose}
      saving={save.isPending || !good.length || bad > 0}
      saveLabel={t('lots.importSave', { count: good.length })}
      onSubmit={submit}
    >
      <p className="text-sm text-muted-foreground">
        {t('lots.importShared', { method: t(`reception.method.${method}`), file: certificateName ?? t('lots.noCertificate') })}
      </p>
      <div className="flex items-center gap-2">
        <Checkbox id="by_order" checked={byOrder} onCheckedChange={(v) => setByOrder(!!v)} />
        <Label htmlFor="by_order">{t('lots.byOrder')}</Label>
      </div>
      <Field id="lab_rows" label={t('lots.importLabel')} error={error}>
        <Textarea
          id="lab_rows"
          rows={8}
          className="font-mono text-sm"
          placeholder={byOrder ? 'L-101\t916.5\t1\nL-102\t995\t1' : '1\tL-101\t916.5\t1\n2\tL-102\t995\t1'}
          value={text}
          onChange={(e) => (setText(e.target.value), setError(null))}
        />
      </Field>
      {rows.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm">
            {t('lots.importMatched', { count: good.length })}
            {bad > 0 && <span className="text-destructive"> · {t('lots.importBad', { count: bad })}</span>}
          </p>
          <div className="max-h-64 overflow-y-auto rounded-lg border">
            <table className="w-full text-sm" aria-label={t('lots.importPreview')}>
              <thead className="bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-1.5 font-medium">{t('bars.pasteLine')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('bars.refCol')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('lots.labRef')}</th>
                  <th className="px-3 py-1.5 text-right font-medium">{t('lots.ppt')}</th>
                  <th className="px-3 py-1.5 font-medium">{t('lots.page')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => (
                  <tr key={r.line} className={r.error ? 'text-destructive' : ''}>
                    <td className="px-3 py-1.5">{r.line}</td>
                    <td className="px-3 py-1.5">{r.item ? barOf(r.item) : r.error ? `${r.ref ?? ''} — ${t(`lots.importErr.${r.error}`)}` : r.ref}</td>
                    <td className="px-3 py-1.5">{r.lab_ref ?? '—'}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {r.purity_ppt}
                      {!r.error && <span className="text-muted-foreground"> = {purityFromPpt(Number(r.purity_ppt))}%</span>}
                    </td>
                    <td className="px-3 py-1.5">{r.certificate_page ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </FormDialog>
  );
}
