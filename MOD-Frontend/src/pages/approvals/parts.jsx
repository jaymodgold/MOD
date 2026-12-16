import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

const ACTION_TONE = {
  create: 'bg-info-soft text-info',
  update: 'bg-warning-soft text-warning',
  cancel: 'bg-destructive-soft text-destructive-soft-foreground',
};
const STATUS_TONE = {
  pending: 'bg-warning-soft text-warning',
  approved: 'bg-success-soft text-success',
  returned: 'bg-info-soft text-info',
  rejected: 'bg-destructive-soft text-destructive-soft-foreground',
  cancelled: 'bg-muted text-muted-foreground',
};

export function ActionBadge({ action }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('rounded-md border-transparent', ACTION_TONE[action] ?? 'bg-secondary text-secondary-foreground')}>
      {t(`approvals.actions.${action}`, { defaultValue: action })}
    </Badge>
  );
}

export function StatusBadge({ status }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', STATUS_TONE[status])}>
      {t(`approvals.statuses.${status}`)}
    </Badge>
  );
}

/** Reason box for Reject and Send back (a reason is required for both). */
export function ReasonDialog({ open, decision, pending, onCancel, onConfirm }) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [error, setError] = useState(false);
  const close = () => {
    setNote('');
    setError(false);
    onCancel();
  };
  const submit = () => {
    if (!note.trim()) return setError(true);
    onConfirm(note.trim());
    setNote('');
    setError(false);
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(`approvals.dialog.${decision}.title`)}</DialogTitle>
          <DialogDescription>{t('approvals.dialog.seen')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="reason">
            {t('approvals.dialog.reason')} <span className="text-destructive">*</span>
          </Label>
          <Textarea
            id="reason"
            rows={4}
            value={note}
            aria-invalid={error}
            placeholder={t(`approvals.dialog.${decision}.placeholder`)}
            onChange={(e) => {
              setNote(e.target.value);
              setError(false);
            }}
          />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t('approvals.dialog.required')}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {t('approvals.dialog.cancel')}
          </Button>
          <Button variant={decision === 'reject' ? 'destructive-solid' : 'default'} disabled={pending} onClick={submit}>
            {t(`approvals.buttons.${decision}`)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
