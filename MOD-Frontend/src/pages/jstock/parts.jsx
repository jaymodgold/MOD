import { useTranslation } from 'react-i18next';
import { Gem } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// In stock and in transit blue-grey, reserved and in process gold, sold and delivered neutral, written off red.
const TONE = {
  in_stock: 'bg-info-soft text-info',
  in_transit: 'bg-info-soft text-info',
  reserved: 'bg-warning-soft text-warning',
  in_process: 'bg-warning-soft text-warning',
  written_off: 'bg-destructive-soft text-destructive-soft-foreground',
};

/** Status badge of a jewellery stock record. */
export function JStockStatus({ status }) {
  const { t } = useTranslation();
  return (
    <Badge variant="outline" className={cn('border-transparent', TONE[status] ?? 'bg-success-soft text-muted-foreground')}>
      {t(`jstock.statuses.${status}`)}
    </Badge>
  );
}

/** The piece photo (first picture), or a placeholder. */
export function Photo({ id, alt, className }) {
  return id ? (
    <img src={`/api/attachments/${id}/file`} alt={alt} loading="lazy" className={cn('size-full object-cover', className)} />
  ) : (
    <div className={cn('flex size-full items-center justify-center bg-muted text-muted-foreground', className)}>
      <Gem className="size-8" aria-hidden />
    </div>
  );
}
