import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { FileImage, FileText, Loader2, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

// Files attached to a document (PDF, JPG, PNG; the server checks the content and size).
// Anyone who can see the document sees its files; `canEdit` allows adding and removing.

const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
const MAX_MB = 10;
const size = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function Attachments({ tableName, recordId, canEdit }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const key = ['attachments', tableName, recordId];
  const q = useQuery({ queryKey: key, queryFn: async () => (await api(`/attachments?table_name=${tableName}&record_id=${recordId}`)).data });

  const upload = useMutation({
    mutationFn: async (files) => {
      for (const f of files) {
        const body = new FormData();
        body.append('table_name', tableName);
        body.append('record_id', String(recordId));
        body.append('file', f);
        await api('/attachments', { method: 'POST', body });
      }
    },
    onSuccess: (_d, files) => toast.success(t('files.uploaded', { count: files.length })),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
  const remove = useMutation({
    mutationFn: (id) => api(`/attachments/${id}`, { method: 'DELETE' }),
    onSuccess: () => toast.success(t('files.removed')),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  const send = (list) => {
    const files = [...list];
    const big = files.find((f) => f.size > MAX_MB * 1024 * 1024);
    if (big) return toast.error(t('files.tooBig', { name: big.name, mb: MAX_MB }));
    if (files.length) upload.mutate(files);
  };
  const rows = q.data ?? [];

  return (
    <div className="space-y-3">
      {canEdit && (
        <div
          role="button"
          tabIndex={0}
          onClick={() => input.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), input.current?.click())}
          onDragOver={(e) => (e.preventDefault(), setOver(true))}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => (e.preventDefault(), setOver(false), send(e.dataTransfer.files))}
          className={cn(
            'flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-dashed p-6 text-center text-sm transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            over && 'border-primary bg-primary/5',
          )}
        >
          {upload.isPending ? <Loader2 className="size-5 animate-spin text-muted-foreground" /> : <Upload className="size-5 text-muted-foreground" />}
          <span className="font-medium">{t('files.drop')}</span>
          <span className="text-xs text-muted-foreground">{t('files.types', { mb: MAX_MB })}</span>
          <input
            ref={input}
            type="file"
            multiple
            accept={ACCEPT}
            className="sr-only"
            aria-label={t('files.choose')}
            onChange={(e) => (send(e.target.files), (e.target.value = ''))}
          />
        </div>
      )}
      {rows.length === 0 ? (
        !canEdit && <p className="text-sm text-muted-foreground">{t('files.none')}</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {rows.map((f) => {
            const Icon = f.mime_type === 'application/pdf' ? FileText : FileImage;
            return (
              <li key={f.id} className="flex items-center gap-3 p-3">
                <Icon className="size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <a href={`/api/attachments/${f.id}/file`} target="_blank" rel="noreferrer" className="block truncate font-medium hover:underline">
                    {f.file_name}
                  </a>
                  <p className="text-xs text-muted-foreground">
                    {size(f.size_bytes)} · {dateTime(f.uploaded_at)}
                    {f.uploaded_by?.first_name ? ` · ${f.uploaded_by.first_name} ${f.uploaded_by.last_name}` : ''}
                  </p>
                </div>
                {canEdit && (
                  <Button variant="ghost" size="icon-sm" aria-label={t('files.remove', { name: f.file_name })} disabled={remove.isPending} onClick={() => remove.mutate(f.id)}>
                    <Trash2 />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
