import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';

/** Status badge of a jewellery stock count. */
export function CountStatus({ status }) {
  const { t } = useTranslation();
  const variant = status === 'approved' ? 'default' : status === 'cancelled' ? 'outline' : 'secondary';
  return <Badge variant={variant}>{t(`jcount.statuses.${status}`)}</Badge>;
}
