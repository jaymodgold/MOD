import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Check, Send, Undo2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { shortDateTime } from '@/lib/format';

// "Report sent" chip (B15, from the ledger): the only place to mark a purchase's or purity
// report's report as sent to the party, with undo. `path` is the record's /report-sent or /sent
// endpoint; POST marks it, DELETE undoes it.

export function ReportSent({ sentAt, path, canEdit, disabledReason, onDone }) {
  const { t } = useTranslation();
  const toggle = useMutation({
    mutationFn: (sent) => api(path, { method: sent ? 'POST' : 'DELETE' }),
    onSuccess: (res, sent) => (toast.success(t(sent ? 'purity.sentMsg' : 'purity.unsentMsg')), onDone(res.data)),
  });
  if (sentAt) {
    return (
      <span className="inline-flex items-center gap-1">
        <Badge variant="outline" className="border-transparent bg-success-soft text-success" title={shortDateTime(sentAt)}>
          <Check className="size-3" /> {t('purity.reportSent')}
        </Badge>
        {canEdit && (
          <Button variant="ghost" size="xs" disabled={toggle.isPending} onClick={() => toggle.mutate(false)} aria-label={t('purity.undoSent')}>
            <Undo2 /> {t('purity.undo')}
          </Button>
        )}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1">
      <Badge variant="outline" className="border-transparent bg-warning-soft text-warning">
        {t('purity.reportToSend')}
      </Badge>
      {canEdit && (
        // A disabled button gets no hover in some browsers, so the tooltip is on the wrapper and the
        // reason is also written next to the button.
        <span className="inline-flex items-center gap-2" title={disabledReason}>
          <Button variant="outline" size="xs" disabled={toggle.isPending || !!disabledReason} onClick={() => toggle.mutate(true)}>
            <Send /> {t('purity.markSent')}
          </Button>
          {disabledReason && <span className="text-xs text-muted-foreground">{disabledReason}</span>}
        </span>
      )}
    </span>
  );
}
