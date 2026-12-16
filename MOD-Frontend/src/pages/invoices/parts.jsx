import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Invoice and payment status badges (B3.2).
const STATUS = { provisional: 'bg-warning-soft text-warning', final: 'bg-success-soft text-success', cancelled: 'bg-muted text-muted-foreground' };
const PAY = { unpaid: 'bg-destructive-soft text-destructive-soft-foreground', partly_paid: 'bg-warning-soft text-warning', paid: 'bg-success-soft text-success', overpaid: 'bg-info-soft text-info' };

export function InvoiceStatus({ status }) {
  const { t } = useTranslation();
  return <Badge variant="outline" className={cn('border-transparent', STATUS[status])}>{t(`invoices.status.${status}`)}</Badge>;
}

export function PaymentStatus({ status }) {
  const { t } = useTranslation();
  if (!status) return null;
  return <Badge variant="outline" className={cn('border-transparent', PAY[status])}>{t(`invoices.payment.${status}`)}</Badge>;
}
