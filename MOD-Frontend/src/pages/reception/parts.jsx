import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const TONE = {
  received: 'bg-primary/10 text-primary',
  in_lab: 'bg-warning/15 text-warning',
  tested: 'bg-success/15 text-success',
  in_stock: 'bg-success/15 text-success',
  invoiced: 'bg-muted text-foreground',
  closed: 'bg-muted text-muted-foreground',
  cancelled: 'bg-destructive/15 text-destructive',
  returned: 'bg-destructive/15 text-destructive',
};

export function StatusBadge({ status }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', TONE[status])}>
      {t(`reception.status.${status}`)}
    </Badge>
  );
}
