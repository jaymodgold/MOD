import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { ActiveBadge, Table } from '../setup/common';
import { ShippingRateDialog, num } from '../shipping/rate-dialog';

// The shipping charge per gram of one bullion supplier/customer (B33): its own rate for an office, in the office's
// currency. An office with no rate here uses the office default, shown below.

const rateText = (r) => `${num(r.rate_per_g)} ${r.currency_code}`;

export function PartyShipping({ partyId, manage }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(null);
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data });
  const own = useQuery({ queryKey: ['shipping-rates', 'of', partyId], queryFn: async () => (await api(`/bullion/shipping-rates?party_id=${partyId}&page_size=200`)).data });
  const defaults = useQuery({ queryKey: ['shipping-rates', 'default'], queryFn: async () => (await api('/bullion/shipping-rates?scope=default&page_size=200')).data });
  const rows = own.data ?? [];
  const columns = [
    { key: 'office', label: t('shipping.office'), title: true, render: (r) => <span className="font-medium">{r.location.code} — {r.location.name}</span> },
    { key: 'rate', label: t('shipping.rate'), className: 'text-right tabular-nums', render: rateText },
    { key: 'status', label: t('setup.status'), render: (r) => <ActiveBadge active={r.is_active} /> },
  ];
  const active = (defaults.data ?? []).filter((d) => d.is_active);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">{t('shipping.tabIntro')}</p>
        {manage && (
          <Button onClick={() => setOpen('new')}>
            <Plus /> {t('shipping.add')}
          </Button>
        )}
      </div>
      <Table columns={columns} rows={rows} loading={own.isPending} empty={t('shipping.emptyOwn')} onRowClick={manage ? setOpen : undefined} rowLabel={(r) => `${r.location.code} ${rateText(r)}`} />
      {active.length > 0 && (
        <div className="space-y-1 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">{t('shipping.defaultsUsed')}</p>
          <ul className="space-y-0.5">
            {active.map((d) => (
              <li key={d.id}>
                {d.location.code}: {rateText(d)} {t('shipping.perGramShort')}
              </li>
            ))}
          </ul>
        </div>
      )}
      {open && <ShippingRateDialog rate={open} partyId={partyId} offices={offices.data ?? []} taken={rows.map((r) => r.location_id)} onClose={() => setOpen(null)} />}
    </div>
  );
}
