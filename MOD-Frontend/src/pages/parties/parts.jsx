import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { ActiveBadge } from '../setup/common';

/** Active / Inactive once approved; otherwise "Pending approval" or "Rejected". */
export function ApprovalBadge({ party }) {
  const { t } = useTranslation();
  if (party.approval_status === 'approved') return <ActiveBadge active={party.is_active} />;
  return (
    <Badge variant="outline" className={cn('border-transparent', party.approval_status === 'pending' ? 'bg-warning-soft text-warning' : 'bg-destructive-soft text-destructive-soft-foreground')}>
      {t(`parties.approval.${party.approval_status}`)}
    </Badge>
  );
}

/** A balance: negative (we owe them) in the destructive colour. */
export function Signed({ value, children }) {
  return <span className={cn('tabular-nums', value < 0 && 'text-destructive')}>{children}</span>;
}
