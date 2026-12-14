import { useTranslation } from 'react-i18next';
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Payment status and direction (B4.2).
const TONE = { pending: 'bg-warning/15 text-warning', approved: 'bg-success/15 text-success', rejected: 'bg-destructive/10 text-destructive', cancelled: 'bg-muted text-muted-foreground' };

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
    <span className={cn('inline-flex items-center gap-1', In ? 'text-success' : 'text-foreground')}>
      <Icon className="size-4" /> {t(`payments.dir.${direction}`)}
    </span>
  );
}
