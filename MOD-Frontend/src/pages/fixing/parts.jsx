import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Fixing status badge.
const TONE = {
  pending: 'bg-warning/15 text-warning',
  open: 'bg-info/15 text-info',
  partly_allocated: 'bg-info/15 text-info',
  allocated: 'bg-success/15 text-success',
  rejected: 'bg-destructive/10 text-destructive',
  cancelled: 'bg-muted text-muted-foreground',
};

export function FixStatus({ status }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', TONE[status])}>
      {t(`fixing.status.${status}`)}
    </Badge>
  );
}
