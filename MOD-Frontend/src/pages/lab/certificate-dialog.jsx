import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle, FileUp, Loader2, X } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { FormDialog } from '../setup/common';
import { imagesFromClipboard } from '../reception/clipboard-images';
import { shrink } from '../reception/resize-image';

// "Read certificate" on a sent lot (B25): pick the lab's certificate (a PDF, or photos of the pages),
// Claude reads the purity of each page (POST /bullion/lab/lots/:id/read-certificate) and matches it
// to the bars. The user checks the table, then Save attaches the file and saves the results the same
// way as "Import results". Nothing is saved before that.

const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,application/pdf';
const MAX = 10;
const SELECT = 'h-8 w-full rounded-md border bg-background px-2 text-sm';

export function CertificateDialog({ lot, method, onDone, onClose }) {
  const { t } = useTranslation();
  const input = useRef(null);
  const [files, setFiles] = useState([]);
  const [over, setOver] = useState(false);
  const [draft, setDraft] = useState(null);
  const [sent, setSent] = useState([]);
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');

  const add = (list) => setFiles((f) => [...f, ...Array.from(list ?? [])].slice(0, MAX));
  useEffect(() => {
    if (draft) return undefined;
    const onPaste = (e) => {
      const pics = imagesFromClipboard(e.clipboardData);
      if (!pics.length) return;
      e.preventDefault();
      setFiles((f) => [...f, ...pics].slice(0, MAX));
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [draft]);

  const read = useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      const prepared = await Promise.all(files.map(shrink));
      const body = new FormData();
      for (const f of prepared) body.append('files', f);
      const res = await api(`/bullion/lab/lots/${lot.id}/read-certificate`, { method: 'POST', body });
      return { draft: res.data, prepared };
    },
    onSuccess: ({ draft: d, prepared }) => {
      setError('');
      setDraft(d);
      setSent(prepared);
      setRows(d.rows.map((r) => ({ ...r, use: !!r.item_id && r.purity_ppt != null, purity: r.purity_ppt == null ? '' : String(r.purity_ppt), item: r.item_id ? String(r.item_id) : '' })));
    },
    onError: (e) => setError(e.message),
  });

  const barOf = (i) => (i.reception ? `${i.reception.reception_no} · ${t('bars.ref', { n: i.piece?.line_no })}` : i.stock?.stock_code);
  const set = (k, patch) => setRows((rs) => rs.map((r, i) => (i === k ? { ...r, ...patch } : r)));
  const chosen = rows.filter((r) => r.use);
  const itemCount = (id) => chosen.filter((r) => r.item === id).length;
  const rowError = (r) => {
    if (!r.item) return t('certRead.errBar');
    if (itemCount(r.item) > 1) return t('certRead.errTwice');
    const n = Number(r.purity);
    if (r.purity === '' || !Number.isFinite(n) || n <= 0 || n > 1000 || !/^\d+(\.\d{1,2})?$/.test(r.purity.trim())) return t('certRead.errPurity');
    return null;
  };
  const bad = chosen.filter((r) => rowError(r)).length;

  const save = useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      // One PDF: its pages are linked to the results. Anything else: files are attached, no page.
      const onePdf = sent.length === 1 && sent[0].type === 'application/pdf';
      let attachmentId = null;
      for (const f of sent) {
        const body = new FormData();
        body.append('table_name', 'bullion_lab_lot');
        body.append('record_id', String(lot.id));
        body.append('file', f);
        const res = await api('/attachments', { method: 'POST', body });
        if (attachmentId == null) attachmentId = res.data.id;
      }
      const results = chosen.map((r) => ({
        item_id: Number(r.item),
        lab_ref: r.report_no || null,
        purity_ppt: Number(r.purity),
        ...(onePdf && r.page ? { certificate_page: r.page } : {}),
        ...(r.deviation && r.deviation !== 'none' ? { remarks: r.deviation } : {}),
      }));
      return api(`/bullion/lab/lots/${lot.id}/results`, {
        method: 'POST',
        body: { test_method: draft.test_method && draft.test_method !== 'unknown' ? draft.test_method : method, tested_at: draft.tested_at || undefined, certificate_attachment_id: attachmentId, results },
      });
    },
    onSuccess: (res) => (toast.success(t('lots.imported', { count: chosen.length })), onDone(res.data.lot), onClose()),
    onError: (e) => setError(e.fields?.[0]?.message ?? e.message),
  });

  if (!draft) {
    return (
      <FormDialog
        open
        wide
        title={t('certRead.title')}
        description={t('certRead.text')}
        onClose={onClose}
        saving={!files.length || read.isPending}
        saveLabel={read.isPending ? t('aiRead.reading') : t('certRead.read')}
        onSubmit={(e) => (e.preventDefault(), files.length && read.mutate())}
      >
        <div
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), input.current?.click())}
          onDragOver={(e) => (e.preventDefault(), setOver(true))}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => (e.preventDefault(), setOver(false), add(e.dataTransfer.files))}
          className={cn('flex min-h-28 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground transition-colors hover:bg-muted/50', over && 'border-primary bg-primary/5')}
        >
          <FileUp className="size-6" />
          <span>{t('aiRead.drop')}</span>
          <span className="text-xs">{t('certRead.kinds')}</span>
          <input ref={input} type="file" multiple accept={ACCEPT} className="sr-only" aria-label={t('certRead.choose')} onChange={(e) => (add(e.target.files), (e.target.value = ''))} />
        </div>
        {files.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs">
                {f.name}
                <button type="button" aria-label={t('files.remove', { name: f.name })} onClick={() => setFiles(files.filter((_, k) => k !== i))}>
                  <X className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {read.isPending && (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> {t('aiRead.wait')}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </FormDialog>
    );
  }

  // Every bar still waiting for a result can be chosen, so a wrong match is a one-click fix.
  const options = (r) => lot.items.filter((i) => !i.lab_report_id || String(i.id) === r.item);
  return (
    <FormDialog
      open
      wide
      title={t('certRead.reviewTitle')}
      description={t('certRead.reviewText')}
      onClose={onClose}
      saving={save.isPending || !chosen.length || bad > 0}
      saveLabel={t('lots.importSave', { count: chosen.length })}
      onSubmit={(e) => (e.preventDefault(), chosen.length && !bad && save.mutate())}
      extra={
        <button type="button" className="text-sm underline" onClick={() => setDraft(null)}>
          {t('aiRead.back')}
        </button>
      }
    >
      {draft.warnings.length > 0 && (
        <ul role="alert" className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          {draft.warnings.map((w, i) => (
            <li key={i} className="flex gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
              {w.message}
            </li>
          ))}
        </ul>
      )}
      <div className="max-h-80 overflow-auto rounded-lg border">
        <table className="w-full text-sm" aria-label={t('certRead.table')}>
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5 font-medium">{t('certRead.use')}</th>
              <th className="px-3 py-1.5 font-medium">{t('lots.page')}</th>
              <th className="px-3 py-1.5 font-medium">{t('lots.labRef')}</th>
              <th className="px-3 py-1.5 font-medium">{t('bars.refCol')}</th>
              <th className="px-3 py-1.5 text-right font-medium">{t('lots.ppt')}</th>
            </tr>
          </thead>
          <tbody className="divide-y align-top">
            {rows.map((r, k) => {
              const err = r.use ? rowError(r) : null;
              return (
                <tr key={k} className={cn(!r.use && 'opacity-50', r.warnings.length > 0 && r.use && 'bg-amber-500/10')}>
                  <td className="px-3 py-1.5">
                    <Checkbox checked={r.use} onCheckedChange={(v) => set(k, { use: !!v })} aria-label={t('certRead.useRow', { page: r.page })} />
                  </td>
                  <td className="px-3 py-1.5">{r.page ?? '—'}</td>
                  <td className="px-3 py-1.5">{r.report_no || '—'}</td>
                  <td className="min-w-48 px-3 py-1.5">
                    <select className={SELECT} aria-label={t('certRead.barOf', { page: r.page })} value={r.item} onChange={(e) => set(k, { item: e.target.value })}>
                      <option value="">{t('certRead.chooseBar')}</option>
                      {options(r).map((i) => (
                        <option key={i.id} value={String(i.id)}>
                          {barOf(i)}
                        </option>
                      ))}
                    </select>
                    {r.warnings.map((w, i) => (
                      <p key={i} className="mt-1 flex gap-1 text-xs text-amber-700 dark:text-amber-500">
                        <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                        {w.message}
                      </p>
                    ))}
                    {err && <p className="mt-1 text-xs text-destructive">{err}</p>}
                  </td>
                  <td className="w-28 px-3 py-1.5">
                    <Input inputMode="decimal" className="h-8 text-right tabular-nums" aria-label={t('certRead.purityOf', { page: r.page })} value={r.purity} onChange={(e) => set(k, { purity: e.target.value })} />
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={5} className="px-3 py-4 text-center text-muted-foreground">
                  {t('certRead.none')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </FormDialog>
  );
}
