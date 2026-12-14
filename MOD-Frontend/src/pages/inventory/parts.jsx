import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';

/** Status badge of a stock piece. */
export function StockStatus({ status }) {
  const { t } = useTranslation();
  const variant = status === 'in_stock' ? 'default' : status === 'written_off' ? 'destructive' : status === 'in_transit' || status === 'in_process' ? 'secondary' : 'outline';
  return <Badge variant={variant}>{t(`stock.statuses.${status}`)}</Badge>;
}
