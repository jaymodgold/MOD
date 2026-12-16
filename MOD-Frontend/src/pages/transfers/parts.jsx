import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Soft chips as in the Stitch Transfers list: in transit blue-grey, waiting approval gold,
// received neutral, cancelled red.
const TONE = {
  in_transit: 'bg-info-soft text-info',
  waiting_approval: 'bg-warning-soft text-warning',
  received: 'bg-muted text-muted-foreground',
  cancelled: 'bg-destructive-soft text-destructive-soft-foreground',
};

/** State badge of a transfer. */
export function TransferState({ state }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', TONE[state] ?? 'bg-muted text-muted-foreground')}>
      {t(`transfer.states.${state}`)}
    </Badge>
  );
}
