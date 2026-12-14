import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

// Invoice and payment status badges (B3.2).
const STATUS = { provisional: 'bg-warning/15 text-warning', final: 'bg-success/15 text-success', cancelled: 'bg-muted text-muted-foreground' };
const PAY = { unpaid: 'bg-destructive/10 text-destructive', partly_paid: 'bg-warning/15 text-warning', paid: 'bg-success/15 text-success', overpaid: 'bg-info/15 text-info' };

export function InvoiceStatus({ status }) {
  const { t } = useTranslation();
  return <Badge variant="outline" className={cn('border-transparent', STATUS[status])}>{t(`invoices.status.${status}`)}</Badge>;
}

export function PaymentStatus({ status }) {
  const { t } = useTranslation();
  if (!status) return null;
  return <Badge variant="outline" className={cn('border-transparent', PAY[status])}>{t(`invoices.payment.${status}`)}</Badge>;
}
