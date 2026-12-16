import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Stock status chips as in the Stitch Inventory list: in stock and in transit blue-grey, in process gold,
// sold / delivered / melted neutral, returned and written off red.
const TONE = {
  in_stock: 'bg-info-soft text-info',
  in_transit: 'bg-info-soft text-info',
  in_process: 'bg-warning-soft text-warning',
  delivered: 'bg-success-soft text-muted-foreground',
  sold: 'bg-success-soft text-muted-foreground',
  melted: 'bg-muted text-muted-foreground',
  returned: 'bg-destructive-soft text-destructive-soft-foreground',
  written_off: 'bg-destructive-soft text-destructive-soft-foreground',
};

/** Status badge of a stock piece. */
export function StockStatus({ status }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', TONE[status] ?? 'bg-muted text-muted-foreground')}>
      {t(`stock.statuses.${status}`)}
    </Badge>
  );
}
