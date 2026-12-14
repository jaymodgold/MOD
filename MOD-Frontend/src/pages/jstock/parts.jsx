import { useTranslation } from 'react-i18next';
import { Gem } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

/** Status badge of a jewellery stock record. */
export function JStockStatus({ status }) {
  const { t } = useTranslation();
  const variant = status === 'in_stock' ? 'default' : status === 'written_off' ? 'destructive' : ['reserved', 'in_transit', 'in_process'].includes(status) ? 'secondary' : 'outline';
  return <Badge variant={variant}>{t(`jstock.statuses.${status}`)}</Badge>;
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
