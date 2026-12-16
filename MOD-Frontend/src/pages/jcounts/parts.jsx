import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// In progress gold, submitted blue-grey, approved neutral, cancelled red.
const TONE = {
  open: 'bg-warning-soft text-warning',
  submitted: 'bg-info-soft text-info',
  approved: 'bg-success-soft text-muted-foreground',
  cancelled: 'bg-destructive-soft text-destructive-soft-foreground',
};

/** Status badge of a jewellery stock count. */
export function CountStatus({ status }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', TONE[status] ?? 'bg-muted text-muted-foreground')}>
      {t(`jcount.statuses.${status}`)}
    </Badge>
  );
}
