import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Camera, FileUp, Loader2, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SearchSelect, partyOptionsOf } from '@/components/search-select';
import { api } from '@/lib/api';
import { grams } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Field, FormDialog } from '../setup/common';
import { imagesFromClipboard } from './clipboard-images';
import { shrink } from './resize-image';

// "Create from image" on a new reception: pick photos, screenshots or PDFs of what the supplier gave,
// Claude reads them (POST /bullion/receptions/read-image) and the form is filled with the result.
// Nothing is saved: the user reviews here, then checks every value on the form itself.

const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,application/pdf';

export function ImageReadDialog({ parties, initialFiles = [], onApply, onClose }) {
  const { t } = useTranslation();
  const input = useRef(null);
  const camera = useRef(null);
  const [files, setFiles] = useState(() => initialFiles.slice(0, 6));
  const [over, setOver] = useState(false);
  const [draft, setDraft] = useState(null);
  const [sent, setSent] = useState([]);
  const [partyId, setPartyId] = useState('');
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
      setPartyId(d.party_matches[0] && d.party_matches[0].score >= 0.8 ? String(d.party_matches[0].id) : '');
    },
    onError: (e) => setError(e.message),
  });

  const options = draft
    ? [
        ...draft.party_matches.map((m) => ({ value: String(m.id), label: `${m.name} (${m.party_code})`, search: '' })),
        ...partyOptionsOf((parties ?? []).filter((p) => !draft.party_matches.some((m) => m.id === p.id))),
      ]
    : [];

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
      saving={!draft.pieces.length}
      saveLabel={t('aiRead.fill')}
      onSubmit={(e) => (e.preventDefault(), onApply(draft, sent, partyId))}
      extra={
        <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
          {t('aiRead.back')}
        </Button>
      }
    >
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">{t('aiRead.paper')}</dt>
          <dd className="font-medium">{draft.source_reference ?? t(`aiRead.kind.${draft.document_kind}`)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('aiRead.date')}</dt>
          <dd className="font-medium">{draft.document_date ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('aiRead.nameOnPaper')}</dt>
          <dd className="font-medium">{draft.party_name ?? '—'}</dd>
        </div>
      </dl>
      <Field id="ai_party" label={t('reception.supplier')} hint={draft.party_matches.length ? t('aiRead.matches') : t('aiRead.noMatch')}>
        <SearchSelect id="ai_party" value={partyId} onChange={setPartyId} options={options} placeholder={t('reception.pickSupplier')} />
      </Field>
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
              <th className="px-3 py-1.5 text-right font-medium">{t('aiRead.density')}</th>
              <th className="px-3 py-1.5 text-right font-medium">{t('aiRead.eaux')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {draft.pieces.map((p, i) => (
              <tr key={i} className={p.uncertain ? 'bg-amber-500/10' : ''}>
                <td className="px-3 py-1.5">{p.ref ?? t('bars.ref', { n: i + 1 })}{p.uncertain && <span className="ml-1 text-amber-700" title={p.note ?? ''}>⚠</span>}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{p.weight ? grams(p.weight, 2) : '—'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{p.karat ?? '—'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{p.density ?? '—'}</td>
                <td className="px-3 py-1.5 text-right tabular-nums">{p.eaux_g ?? '—'}</td>
              </tr>
            ))}
            {!draft.pieces.length && (
              <tr>
                <td colSpan={5} className="px-3 py-4 text-center text-muted-foreground">
                  {t('aiRead.noBars')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {draft.notes && (
        <p className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">
          <Sparkles className="mr-1 inline size-3" />
          {draft.notes}
        </p>
      )}
    </FormDialog>
  );
}
