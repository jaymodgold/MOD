import { useTranslation } from 'react-i18next';

/** The record's number in the Gold Settlement Ledger, when it was imported from it (B17). */
export function LedgerRef({ value }) {
  const { t } = useTranslation();
  if (!value) return null;
  return (
    <p className="text-sm text-muted-foreground">
      {t('ledgerRef')}: <span className="font-medium text-foreground">{value}</span>
    </p>
  );
}
