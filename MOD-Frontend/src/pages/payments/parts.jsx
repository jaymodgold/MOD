import { useTranslation } from 'react-i18next';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Payment status and direction (B4.2).
const TONE = { pending: 'bg-warning-soft text-warning', approved: 'bg-success-soft text-success', rejected: 'bg-destructive-soft text-destructive-soft-foreground', cancelled: 'bg-muted text-muted-foreground' };

export function PayStatus({ status }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', TONE[status])}>
      {t(`payments.status.${status}`)}
    </Badge>
  );
}

export function Direction({ direction }) {
  const { t } = useTranslation();
  const In = direction === 'in';
  const Icon = In ? ArrowDownLeft : ArrowUpRight;
  return (
    <span className="inline-flex items-center gap-1 text-foreground">
      <Icon className={cn('size-3.5', In ? 'text-secondary-foreground' : 'text-muted-foreground')} /> {t(`payments.dir.${direction}`)}
    </span>
  );
}
