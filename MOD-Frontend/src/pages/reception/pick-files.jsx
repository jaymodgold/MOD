import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileUp, X } from 'lucide-react';
import { cn } from '@/lib/utils';

// Photos and assay documents picked on a new reception (Stitch "Photos & assay documents"): a slim
// dashed drop zone; the files are uploaded to the reception once it is saved.

const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

export function PickFiles({ files, onChange, text }) {
  const { t } = useTranslation();
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const add = (list) => onChange([...files, ...Array.from(list ?? [])]);
  return (
    <div className="space-y-2">
      <div
        role="button"
        tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), input.current?.click())}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => (e.preventDefault(), setOver(false), add(e.dataTransfer.files))}
        className={cn('flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed px-3 text-sm text-muted-foreground transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none', over && 'border-primary bg-primary/5')}
      >
        <FileUp className="size-4" />
        {text ?? t('reception.dropFiles')}
        <input ref={input} type="file" multiple accept={ACCEPT} className="sr-only" aria-label={t('files.choose')} onChange={(e) => (add(e.target.files), (e.target.value = ''))} />
      </div>
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {files.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs">
              {f.name}
              <button type="button" aria-label={t('files.remove', { name: f.name })} onClick={() => onChange(files.filter((_, k) => k !== i))}>
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
