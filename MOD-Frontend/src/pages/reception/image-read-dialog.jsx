import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Camera, FileUp, Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { grams } from '@/lib/format';
import { cn } from '@/lib/utils';
import { FormDialog } from '../setup/common';
import { imagesFromClipboard } from './clipboard-images';
import { shrink } from './resize-image';

// "Create from image" on a new reception: pick photos, screenshots or PDFs of what the supplier gave,
// Claude reads them (POST /bullion/receptions/read-image) and the form is filled with the result.
// Only the bars (weight and carat) are read and filled. Nothing is saved: the user reviews here, then checks
// every value on the form itself.

const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,application/pdf';

// `applyLabel(draft)` and `applying` let a caller whose "apply" does real work (the purchase invoice makes the
// reception at once) name the button and show it is busy; the reception form uses the defaults.
export function ImageReadDialog({ initialFiles = [], onApply, onClose, applyLabel, applying = false }) {
  const { t } = useTranslation();
  const input = useRef(null);
  const camera = useRef(null);
  const [files, setFiles] = useState(() => initialFiles.slice(0, 6));
  const [over, setOver] = useState(false);
  const [draft, setDraft] = useState(null);
  const [sent, setSent] = useState([]);
  const [error, setError] = useState('');

  const add = (list) => setFiles((f) => [...f, ...Array.from(list ?? [])].slice(0, 6));
  // Ctrl+V: a screenshot or a copied picture is added like a chosen file (only while picking).
  useEffect(() => {
    if (draft) return undefined;
    const onPaste = (e) => {
      const pics = imagesFromClipboard(e.clipboardData);
      if (!pics.length) return;
      e.preventDefault();
      setFiles((f) => [...f, ...pics].slice(0, 6));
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
      const res = await api('/bullion/receptions/read-image', { method: 'POST', body });
      return { draft: res.data, prepared };
    },
    onSuccess: ({ draft: d, prepared }) => {
      setError('');
      setDraft(d);
      setSent(prepared);
    },
    onError: (e) => setError(e.message),
  });

  if (!draft) {
    return (
      <FormDialog
        open
        wide
        title={t('aiRead.title')}
        description={t('aiRead.text')}
        onClose={onClose}
        saving={!files.length || read.isPending}
        saveLabel={read.isPending ? t('aiRead.reading') : t('aiRead.read')}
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
          <span className="text-xs">{t('aiRead.kinds')}</span>
          <span className="text-xs font-medium">{t('aiRead.pasteHint')}</span>
          <input ref={input} type="file" multiple accept={ACCEPT} className="sr-only" aria-label={t('aiRead.choose')} onChange={(e) => (add(e.target.files), (e.target.value = ''))} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => camera.current?.click()}>
            <Camera /> {t('aiRead.camera')}
          </Button>
          <input ref={camera} type="file" accept="image/*" capture="environment" className="sr-only" aria-label={t('aiRead.cameraInput')} onChange={(e) => (add(e.target.files), (e.target.value = ''))} />
          <span className="text-xs text-muted-foreground">{t('aiRead.max')}</span>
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

  return (
    <FormDialog
      open
      wide
      title={t('aiRead.reviewTitle')}
      description={t('aiRead.reviewText')}
      onClose={onClose}
      saving={!draft.pieces.length || applying}
      saveLabel={applyLabel ? applyLabel(draft) : t('aiRead.fill')}
      onSubmit={(e) => (e.preventDefault(), onApply(draft, sent))}
      extra={
        <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
          {t('aiRead.back')}
        </Button>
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
      <div className="max-h-64 overflow-auto rounded-lg border">
        <table className="w-full text-sm" aria-label={t('aiRead.bars')}>
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5 font-medium">{t('bars.refCol')}</th>
              <th className="px-3 py-1.5 text-right font-medium">{t('bars.weight')}</th>
              <th className="px-3 py-1.5 text-right font-medium">{t('bars.karat')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {draft.pieces.map((p, i) => (
              <tr key={i} className={p.uncertain ? 'bg-amber-500/10' : ''}>
                <td className="px-3 py-1.5">{t('bars.ref', { n: i + 1 })}{p.uncertain && <span className="ml-1 text-amber-700" role="img" aria-label={t('aiRead.check')}>⚠</span>}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{p.weight ? grams(p.weight, 2) : '—'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{p.karat ?? '—'}</td>
              </tr>
            ))}
            {!draft.pieces.length && (
              <tr>
                <td colSpan={3} className="px-3 py-4 text-center text-muted-foreground">
                  {t('aiRead.noBars')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </FormDialog>
  );
}
