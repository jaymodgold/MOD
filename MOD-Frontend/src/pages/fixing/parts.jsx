import { useTranslation } from 'react-i18next';
import { Tone } from '@/components/tone';

// Fixing status badge.
const TONE = { pending: 'amber', open: 'blue', partly_allocated: 'violet', allocated: 'green', rejected: 'red', cancelled: 'grey' };

export function FixStatus({ status }) {
  const { t } = useTranslation();
  return <Tone tone={TONE[status]}>{t(`fixing.status.${status}`)}</Tone>;
}
