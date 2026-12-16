import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const TONE = {
  received: 'bg-secondary text-foreground',
  in_lab: 'bg-warning-soft text-warning',
  tested: 'bg-info-soft text-info',
  in_stock: 'bg-info-soft text-info',
  invoiced: 'bg-info-soft text-info',
  closed: 'bg-success-soft text-muted-foreground',
  cancelled: 'bg-destructive-soft text-destructive-soft-foreground',
  returned: 'bg-destructive-soft text-destructive-soft-foreground',
};

export function StatusBadge({ status }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', TONE[status])}>
      {t(`reception.status.${status}`)}
    </Badge>
  );
}
