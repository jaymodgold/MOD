import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Open jobs gold, completed neutral blue-grey, cancelled red.
const TONE = {
  open: 'bg-warning-soft text-warning',
  completed: 'bg-info-soft text-info',
  cancelled: 'bg-destructive-soft text-destructive-soft-foreground',
};

/** Status badge of a refining job. */
export function JobStatus({ status }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', TONE[status] ?? 'bg-muted text-muted-foreground')}>
      {t(`refining.statuses.${status}`)}
    </Badge>
  );
}
