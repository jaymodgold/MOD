import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';

/** State badge of a transfer. */
export function TransferState({ state }) {
  const { t } = useTranslation();
  const variant = state === 'received' ? 'default' : state === 'cancelled' ? 'outline' : state === 'in_transit' ? 'secondary' : 'outline';
  return <Badge variant={variant}>{t(`transfer.states.${state}`)}</Badge>;
}
