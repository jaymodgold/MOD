import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';

/** Status badge of a refining job. */
export function JobStatus({ status }) {
  const { t } = useTranslation();
  const variant = status === 'completed' ? 'default' : status === 'open' ? 'secondary' : 'outline';
  return <Badge variant={variant}>{t(`refining.statuses.${status}`)}</Badge>;
}
