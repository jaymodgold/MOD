import { useState } from 'react';
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { partyOptionsOf } from '@/components/search-select';
import { useAuth } from '@/auth/use-auth';
import { can } from '@/nav/menus';
import { api } from '@/lib/api';
import { ActiveBadge, PageHeader, SearchBox, Table } from './common';
import { ShippingRateDialog, num } from '../shipping/rate-dialog';

// Shipping charge per gram (B33): the default of each office and the rates of single suppliers/customers
// (which win over the default). In the office's own currency. The invoice screen suggests the charge from these.

const rateText = (r) => `${num(r.rate_per_g)} ${r.currency_code}`;

export default function ShippingRates() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { module } = useParams();
  const manage = can(user, module, 'bullion.party_rate.manage');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(null); // { kind: 'default' | 'party', rate: 'new' | row }
  const offices = useQuery({ queryKey: ['locations', 'active'], queryFn: async () => (await api('/locations?status=active')).data });
  const defaults = useQuery({ queryKey: ['shipping-rates', 'default'], queryFn: async () => (await api('/bullion/shipping-rates?scope=default&page_size=200')).data });
  const party = useQuery({ queryKey: ['shipping-rates', 'party'], queryFn: async () => (await api('/bullion/shipping-rates?scope=party&page_size=200')).data });
  const parties = useQuery({ queryKey: ['parties', 'pick'], queryFn: async () => (await api('/parties?status=active&page_size=200')).data, enabled: manage });
  const shown = (party.data ?? []).filter((r) => !search || r.party?.name.toLowerCase().includes(search.toLowerCase()));
  const defaultCols = [
    { key: 'office', label: t('shipping.office'), title: true, render: (r) => <span className="font-medium">{r.location.code} — {r.location.name}</span> },
    { key: 'rate', label: t('shipping.rate'), className: 'text-right tabular-nums', render: rateText },
    { key: 'status', label: t('setup.status'), render: (r) => <ActiveBadge active={r.is_active} /> },
  ];
  const partyCols = [
    { key: 'party', label: t('shipping.party'), title: true, render: (r) => <span className="font-medium">{r.party?.name}</span> },
    { key: 'office', label: t('shipping.office'), render: (r) => r.location.code },
    { key: 'rate', label: t('shipping.rate'), className: 'text-right tabular-nums', render: rateText },
    { key: 'status', label: t('setup.status'), render: (r) => <ActiveBadge active={r.is_active} /> },
  ];
  const dialog =
    open &&
    (open.kind === 'default' ? (
      <ShippingRateDialog rate={open.rate} offices={offices.data ?? []} taken={(defaults.data ?? []).map((r) => r.location_id)} onClose={() => setOpen(null)} />
    ) : (
      <ShippingRateDialog rate={open.rate} partyOptions={partyOptionsOf(parties.data)} offices={offices.data ?? []} onClose={() => setOpen(null)} />
    ));
  return (
    <div className="space-y-8">
      <PageHeader title={t('nav.shipping-rates')} subtitle={t('shipping.subtitle')} />
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">{t('shipping.defaultsTitle')}</h2>
            <p className="text-sm text-muted-foreground">{t('shipping.defaultsIntro')}</p>
          </div>
          {manage && (
            <Button onClick={() => setOpen({ kind: 'default', rate: 'new' })}>
              <Plus /> {t('shipping.newDefault')}
            </Button>
          )}
        </div>
        <Table columns={defaultCols} rows={defaults.data ?? []} loading={defaults.isPending} empty={t('shipping.emptyDefaults')} onRowClick={manage ? (r) => setOpen({ kind: 'default', rate: r }) : undefined} rowLabel={(r) => `${r.location.code} ${rateText(r)}`} />
      </section>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">{t('shipping.partyTitle')}</h2>
            <p className="text-sm text-muted-foreground">{t('shipping.partyIntro')}</p>
          </div>
          {manage && (
            <Button onClick={() => setOpen({ kind: 'party', rate: 'new' })}>
              <Plus /> {t('shipping.newParty')}
            </Button>
          )}
        </div>
        <SearchBox value={search} onChange={setSearch} placeholder={t('shipping.searchParty')} />
        <Table columns={partyCols} rows={shown} loading={party.isPending} empty={t('shipping.emptyParty')} onRowClick={manage ? (r) => setOpen({ kind: 'party', rate: r }) : undefined} rowLabel={(r) => `${r.party?.name} ${r.location.code} ${rateText(r)}`} />
      </section>
      {dialog}
    </div>
  );
}
